import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys

from mac_config import BLOCK, prepare_anchor
from policy import PROBES

MAC = sys.platform == "darwin"
WIN = sys.platform == "win32"
BASE = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Privacy Desk" if WIN else Path("/Library/PrivilegedHelperTools/PrivacyDesk")
PF = "/sbin/pfctl"
ANCHOR = "privacy-desk"


def run(*args, data=None, timeout=6):
    result = subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            encoding="utf-8", errors="replace", timeout=timeout,
                            creationflags=0x08000000 if WIN else 0)
    if result.returncode:
        raise RuntimeError((result.stderr or result.stdout or "Exit code %d" % result.returncode).strip()[:500])
    return result.stdout


def atomic(path, content, mode=0o600):
    temp = path.with_suffix(path.suffix + ".new")
    with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode), "w", encoding="utf-8") as file:
        file.write(content)
        file.flush()
        os.fsync(file.fileno())
    os.replace(temp, path)


def mac_route(addr):
    family = "-inet6" if ":" in addr else "-inet"
    try:
        route = run("/sbin/route", "-n", "get", family, addr, timeout=2)
        match = re.search(r"^\s*interface:\s*(\w+)", route, re.M)
        return match[1] if match else None
    except RuntimeError as error:
        if any(word in str(error).lower() for word in ("not permitted", "permission denied")):
            raise
        return None


def mac_interfaces(output):
    interfaces = []
    for match in re.finditer(r"^((?:utun|tun|wg|ppp|ipsec)[0-9]+): flags=[^<]+<([^>]+)>[^\n]*\n((?:[ \t].*\n)*)", output, re.M):
        name, flags, addresses = match.groups()
        if "UP" not in flags.split(",") or not re.search(r"^[ \t]+inet(?:6)? (?!fe80:)", addresses, re.M):
            continue
        sock = Path("/var/run/wireguard") / (name + ".sock")
        interfaces.append({"id": name, "name": name, "wireguard": name.startswith("wg") or sock.is_socket()})
    return interfaces


def mac_observe(details=False):
    output = run("/sbin/ifconfig", "-a")
    routes = {}
    notes = []
    for family, probes in PROBES.items():
        try:
            routes[str(family)] = [mac_route(addr) for addr in probes]
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            routes[str(family)] = [None] * len(probes)
            notes.append(str(error))
    interfaces = mac_interfaces(output)
    vpn = run("/usr/sbin/scutil", "--nc", "list") if details else ""
    resolver_routes = []
    if details:
        dns = run("/usr/sbin/scutil", "--dns")
        for raw in list(dict.fromkeys(re.findall(r"nameserver\[\d+\]\s*:\s*(\S+)", dns)))[:8]:
            ip = raw.split("%")[0]
            try:
                address = ipaddress.ip_address(ip)
                route = raw.split("%")[-1] if "%" in raw else mac_route(ip)
                resolver_routes.append({"ip": str(address), "interface": route})
            except (ValueError, RuntimeError, subprocess.TimeoutExpired):
                resolver_routes.append({"ip": ip, "interface": None})
    return {"interfaces": interfaces, "routes": routes, "dns": resolver_routes,
            "system": [line.strip()[:180] for line in vpn.splitlines() if "(Connected)" in line],
            "warning": notes[0] if notes else ""}


def observe(details=False):
    if MAC:
        return mac_observe(details)
    if WIN:
        command = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        return json.loads(run(str(command), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                              "-File", str(Path(__file__).with_name("observe.ps1")),
                              str(details).lower(), timeout=16))
    raise RuntimeError("Supported systems are macOS and Windows")


def pf_rules(target):
    if target["mode"] == "off":
        return ""
    lines = ["pass quick on lo0 all no state"]
    if target["mode"] == "on":
        for family, iface in target["interfaces"].items():
            lines.append("pass quick on %s %s all no state" % (iface, "inet" if family == 4 else "inet6"))
        for network in target["lan"]:
            family = "inet6" if ":" in network else "inet"
            lines += ["pass out quick %s to %s no state" % (family, network),
                      "pass in quick %s from %s no state" % (family, network)]
        for rule in target["rules"]:
            family = "inet6" if ":" in rule["network"] else "inet"
            spec = "%s proto %s" % (family, rule["protocol"])
            peer = "%s port %d" % (rule["network"], rule["port"])
            lines += ["pass out quick %s to %s no state" % (spec, peer),
                      "pass in quick %s from %s no state" % (spec, peer)]
    # A quick inbound barrier prevents later PF anchors from creating permissive states.
    lines.append("block drop quick all")
    signature = hashlib.sha256("\n".join(lines).encode()).hexdigest()[:24]
    return "".join('%s label "pd-%s-%d"\n' % (line, signature, i) for i, line in enumerate(lines))


class MacFirewall:
    def __init__(self):
        self.boot_rules = BASE / "boot.pf"
        self.token_file = BASE / "pf.token"

    def _parent(self):
        rules = run(PF, "-s", "rules")
        if not rules.splitlines() or not re.match(r'^anchor "privacy-desk" (?:all )?quick\b|^anchor "privacy-desk" quick', rules.splitlines()[0]):
            raise RuntimeError("The cletch PF entry point is missing. Reinstall the service.")

    def guard_ready(self):
        run("/bin/launchctl", "print", "system/local.privacydesk.recovery")

    def prepare(self):
        self._owned_rules()
        try:
            self._parent()
        except RuntimeError:
            prepare_anchor(run, self._can_reload_main)
            self._parent()
        if BLOCK not in Path("/etc/pf.conf").read_bytes():
            raise RuntimeError("Another configuration owns the PF anchor with this name")

    @staticmethod
    def _owned_rules():
        rules = run(PF, "-a", ANCHOR, "-s", "rules")
        if any(not re.search(r'label "pd-[0-9a-f]{24}-[0-9]+"', line) for line in rules.splitlines() if line.strip()):
            raise RuntimeError("Unrelated rules were found in the privacy-desk anchor")
        return rules

    @staticmethod
    def _can_reload_main():
        # Refuse to replace a main ruleset with custom live filters or translations.
        for kind, directive in (("rules", "anchor"), ("nat", "(?:nat|rdr|binat)-anchor")):
            lines = run(PF, "-a", "*", "-s", kind).splitlines()
            for line in lines:
                line = line.strip()
                if line in ("", "}"):
                    continue
                pattern = directive + r' "(?:com\.apple(?:/\*)?|privacy-desk)"(?: all)?(?: \{)?'
                if not re.fullmatch(pattern, line):
                    return False
        return True

    def _enabled(self):
        return bool(re.search(r"Status:\s+Enabled", run(PF, "-s", "info")))

    @staticmethod
    def _boot_id():
        try:
            return run("/usr/sbin/sysctl", "-n", "kern.bootsessionuuid").strip()
        except RuntimeError:
            stamp = run("/usr/sbin/sysctl", "-n", "kern.boottime")
            match = re.search(r"sec = (\d+),", stamp)
            if not match:
                raise RuntimeError("Could not identify the macOS boot session")
            return match[1]

    def _enable(self):
        boot_id = self._boot_id()
        if self.token_file.exists() and self._enabled():
            if self.token_file.read_text().partition(" ")[0] == boot_id:
                return
        result = subprocess.run((PF, "-E"), capture_output=True, text=True, timeout=6)
        token = re.search(r"Token\s*:\s*(\d+)", result.stderr + result.stdout)
        if result.returncode or not token:
            raise RuntimeError("Could not obtain a PF enable reference: " + result.stderr[:240])
        atomic(self.token_file, boot_id + " " + token[1])

    def apply(self, target):
        rules = pf_rules(target)
        if rules:
            self._parent()
            self._owned_rules()
            run(PF, "-a", ANCHOR, "-n", "-f", "-", data=rules)
            boot = "" if target.get("temporary") else pf_rules({"mode": "lock"})
            atomic(self.boot_rules, boot, 0o644)
            run(PF, "-a", ANCHOR, "-f", "-", data=rules)
        if rules:
            self._enable()
            # PF consults existing states before evaluating the new quick rules.
            run(PF, "-F", "states")
        else:
            if self.boot_rules.stat().st_size:
                atomic(self.boot_rules, "", 0o644)
            if self._owned_rules().strip():
                run(PF, "-a", ANCHOR, "-F", "rules")
            self.remove()
        self.verify(target)

    def verify(self, target):
        if target["mode"] != "off":
            self._parent()
        expected = re.findall(r'label "(pd-[^"]+)"', pf_rules(target))
        actual = run(PF, "-a", ANCHOR, "-s", "rules")
        if (re.findall(r'label "(pd-[^"]+)"', actual) != expected or
                len([line for line in actual.splitlines() if line.strip()]) != len(expected) or (expected and not self._enabled())):
            raise RuntimeError("Filter rules are missing or changed, or PF is disabled")

    def remove(self):
        if self.token_file.exists():
            boot_id, _, token = self.token_file.read_text().strip().partition(" ")
            if boot_id == self._boot_id() and self._enabled() and token.isdecimal():
                run(PF, "-X", token)
            self.token_file.unlink()


class WindowsFirewall:
    def __init__(self):
        self.executable = str(BASE / "wfp.exe")

    def guard_ready(self):
        command = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        run(str(command), "-NoProfile", "-NonInteractive", "-Command",
            "try { $t = Get-ScheduledTask -TaskName 'Privacy Desk Recovery' -ErrorAction Stop; "
            "if ($t.State -eq 'Disabled') { exit 1 } } catch { exit 1 }")

    def prepare(self):
        pass  # WFP installs its complete policy in the apply transaction.

    @staticmethod
    def payload(target):
        if target["mode"] == "off":
            return ""
        lines = ["active"]
        for family, index in target["interfaces"].items():
            lines.append("interface\t%d\t%s" % (family, index))
        lines += ["lan\t" + network for network in target["lan"]]
        for rule in target["rules"]:
            lines.append("peer\t%s\t%s\t%d\t%s" % (rule["network"], rule["protocol"], rule["port"], rule["app"]))
        return "\n".join(lines) + "\n"

    def apply(self, target):
        run(self.executable, "apply", data=self.payload(target))
        self.verify(target)

    def verify(self, target):
        run(self.executable, "verify", data=self.payload(target))

    def remove(self):
        run(self.executable, "remove")


def connect_probes():
    results = {}
    for family, addresses in PROBES.items():
        sockets = (socket.AF_INET if family == 4 else socket.AF_INET6)
        addr = addresses[0]
        with socket.socket(sockets, socket.SOCK_STREAM) as sock:
            sock.settimeout(1.2)
            try:
                sock.connect((addr, 443))
                results[str(family)] = True
            except OSError:
                results[str(family)] = False
    return results


def firewall():
    return MacFirewall() if MAC else WindowsFirewall()

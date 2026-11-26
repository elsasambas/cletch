import argparse
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
import os
from pathlib import Path
import secrets
import sys
from threading import Event, Lock, Thread, Timer
import time

from platforms import BASE, MAC, WIN, atomic, connect_probes, firewall, observe, run
from policy import DEFAULT, plan, validate

TRIAL_SECONDS = 60
PACKET_TEST_SECONDS = 20
RECOVERY_GRACE = 10


class Desk:
    def __init__(self, directory=BASE, backend=None, discover=observe, probe=connect_probes):
        self.directory = directory
        self.config = self.directory / "settings.json"
        self.deadline_file = self.directory / "trial.deadline"
        self.suspended = self.directory / "suspended"
        self.trial = None
        self.timer = None
        self.revision = 0
        self.backend = backend if backend is not None else firewall()
        self.discover = discover
        self.probe = probe
        self.mutex = Lock()
        self.wake = Event()
        self.dns_wake = Event()
        self.diagnostics = {}
        self.observation = {}
        self.events = deque(maxlen=30)
        self.error = ""
        self.test = None
        self.test_result = None
        self.applied = None
        self.updated = 0
        self.profile = DEFAULT
        self.mode = "off"
        if self.config.exists():
            try:
                saved = json.loads(self.config.read_text(encoding="utf-8"))
                self.profile = validate(saved["profile"])
                self.mode = saved["mode"]
                if self.mode not in ("on", "off", "lock"):
                    raise ValueError("Unknown mode")
            except (KeyError, ValueError, OSError):
                self.mode = "lock"
                self.record("Invalid settings. Emergency Lock enabled.")
        if self.suspended.exists() or self.deadline_file.exists():
            self.mode = "off"
            self.record("Trial rules cleared after service restart")

    def record(self, message):
        self.events.appendleft({"time": datetime.now(timezone.utc).isoformat(), "message": message})

    def effective_mode(self):
        if self.test and self.test["stage"] == "blocked":
            return "lock"
        return self.trial["mode"] if self.trial else self.mode

    def enforce(self, mode=None):
        effective = mode or self.effective_mode()
        desired = plan(self.profile, self.observation, effective)
        if self.trial and effective != "off":
            desired["temporary"] = True
        previous = self.applied
        old_error, self.error = self.error, ""
        try:
            if previous == desired:
                self.backend.verify(desired)
            else:
                self.backend.apply(desired)
            self.applied = desired
        except Exception as error:
            self.error = str(error)[:500] or type(error).__name__
            self.applied = None
            if effective != "off":
                try:
                    fallback = plan(self.profile, {}, "off" if self.trial else "lock")
                    self.backend.apply(fallback)
                    self.applied = fallback
                    if self.trial and not self.test:
                        self.end_trial()
                except Exception as fallback_error:
                    self.error += " • Recovery policy: " + str(fallback_error)[:200]
        if self.applied and self.applied["mode"] == "off" and not self.trial:
            self.deadline_file.unlink(missing_ok=True)
        self.updated = time.time()
        if self.error and self.error != old_error:
            self.record("Rules error: " + self.error)
        if self.applied and previous != self.applied:
            self.record({
                "off": "cletch rules removed",
                "lock": "Emergency Lock enabled",
                "on": "VPN rules applied" if self.applied["interfaces"] else "VPN unavailable. Direct traffic blocked.",
            }[self.applied["mode"]])

    def watch(self):
        while True:
            try:
                seen = self.discover(details=False)
            except Exception as error:
                seen = {"warning": str(error)[:350]}
            with self.mutex:
                self.observation = {**seen, **self.diagnostics}
                self.enforce()
                delay = self.profile["interval"]
            self.wake.wait(delay)
            self.wake.clear()

    def inspect_dns(self):
        while True:
            try:
                observed = self.discover(details=True)
                dns = observed.get("dns", [])
                system = observed.get("system", [])
            except Exception:
                dns, system = [], []
            with self.mutex:
                self.diagnostics = {"dns": dns, "system": system}
                self.observation.update(self.diagnostics)
            self.dns_wake.wait(15)
            self.dns_wake.clear()

    def snapshot(self):
        allowed = (self.applied or {}).get("interfaces", {})
        mode = self.effective_mode()
        if self.error or not self.updated:
            status = "Rules error"
        elif mode == "lock":
            status = "Emergency lock"
        elif mode == "off":
            status = "Exposed"
        elif allowed:
            status = "Protected"
        else:
            status = "VPN down"
        return {"installed": True, "recoveryVersion": 1, "revision": self.revision, "status": status, "profile": self.profile, "mode": mode, "trial": self.trial,
                "observation": self.observation, "allowed": allowed, "updated": self.updated,
                "error": self.error, "events": list(self.events), "test": self.test, "testResult": self.test_result,
                "lockConfirmed": bool(self.applied and self.applied["mode"] == "lock")}

    def save(self, mode, profile):
        atomic(self.config, json.dumps({"mode": mode, "profile": profile}, ensure_ascii=False))
        self.mode, self.profile = mode, profile
        self.suspended.unlink(missing_ok=True)

    def arm_trial(self, mode, seconds):
        if self.mode != "off" or self.trial or self.test or self.deadline_file.exists():
            raise ValueError("Run recover before starting another trial")
        self.backend.guard_ready()
        self.backend.prepare()
        # Save OFF for a service restart. The independent job can clear the kernel
        # rules if the watchdog never gets a chance to verify its own rollback.
        self.save("off", self.profile)
        deadline = time.time() + seconds
        atomic(self.deadline_file, str(int(deadline + RECOVERY_GRACE) + 1) + "\n")
        self.trial = {"id": secrets.token_hex(8), "mode": mode, "endsAt": deadline}
        self.timer = Timer(seconds, self.expire_trial, args=(self.trial["id"],))
        self.timer.daemon = True
        self.timer.start()

    def end_trial(self):
        self.revision += 1
        if self.timer:
            self.timer.cancel()
        self.timer, self.trial, self.test = None, None, None

    def expire_trial(self, trial_id):
        with self.mutex:
            if not self.trial or self.trial["id"] != trial_id:
                return
            interrupted = self.test is not None
            self.end_trial()
            self.enforce("off")
            if interrupted:
                self.test_result = {"error": self.error or "The test expired and cletch removed its rules."}
            self.record("Timed trial ended")
            self.wake.set()

    def action(self, action, payload, revision=None):
        with self.mutex:
            arming = action in ("trial", "test") or (action == "mode" and payload != "off")
            if arming and revision is not None and revision != self.revision:
                raise ValueError("Filter state changed. Retry from the current console.")
            if action in ("mode", "trial"):
                if payload not in ("off", "on", "lock") or (action == "trial" and payload == "off"):
                    raise ValueError("Unknown mode")
                if payload == "on" and not self.profile["tunnel"]:
                    raise ValueError("Select a VPN interface with vpn select first")
                if action == "trial":
                    self.arm_trial(payload, TRIAL_SECONDS)
                elif payload == "off":
                    self.save("off", self.profile)
                    self.end_trial()
                elif payload == "lock" and self.trial:
                    self.test = None
                    self.trial["mode"] = "lock"
                else:
                    if self.trial or self.deadline_file.exists():
                        raise ValueError("End the trial and verify recovery before enabling persistent mode")
                    self.backend.prepare()
                    self.save(payload, self.profile)
                self.enforce()
            elif action == "profile":
                if self.trial:
                    raise ValueError("End the trial before modifying the profile")
                profile = validate(payload)
                if self.mode == "on" and not profile["tunnel"]:
                    raise ValueError("An enabled kill switch requires a selected VPN interface")
                self.save(self.mode, profile)
                self.record("Filter profile updated")
                self.enforce()
            elif action == "test":
                self.arm_trial("off", PACKET_TEST_SECONDS)
                self.test = {"id": self.trial["id"], "stage": "baseline"}
                self.test_result = None
                Thread(target=self.cut_test, args=(self.test["id"],), daemon=True).start()
            elif action == "refresh":
                self.dns_wake.set()
            else:
                raise ValueError("Unknown action")
            self.wake.set()
            return self.snapshot()

    def cut_test(self, test_id):
        result = {"before": {}, "during": {}, "after": {}, "error": ""}
        def current():
            return self.test and self.test["id"] == test_id
        try:
            result["before"] = self.probe()
            with self.mutex:
                if not current():
                    return
                self.test["stage"] = "blocked"
                self.enforce("lock")
                if self.error:
                    raise RuntimeError(self.error)
            result["during"] = self.probe()
        except Exception as error:
            result["error"] = str(error)
        finally:
            with self.mutex:
                if current():
                    self.test["stage"] = "restore"
                    self.enforce("off")
                    result["error"] = self.error or result["error"]
        with self.mutex:
            if not current():
                return
        try:
            result["after"] = self.probe()
        except Exception as error:
            result["error"] = result["error"] or str(error)
        with self.mutex:
            if current():
                self.end_trial()
                if self.applied and self.applied["mode"] == "off":
                    self.deadline_file.unlink(missing_ok=True)
                self.test_result = result
                self.record("Disconnect and recovery test finished")
                self.wake.set()


def serve(owner):
    if MAC and os.geteuid() != 0:
        raise RuntimeError("The system service requires root")
    os.chdir(BASE)
    desk = Desk()
    token = secrets.token_urlsafe(48)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(3)

        def log_message(self, *_):
            pass

        def reply(self, status, value):
            data = json.dumps(value, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def authenticated(self):
            if hmac.compare_digest(self.headers.get("Authorization", "").encode(), b"Bearer " + token.encode()):
                return True
            self.reply(403, {"error": "Access denied"})
            return False

        def do_GET(self):
            if self.authenticated():
                if self.path != "/status":
                    self.reply(404, {"error": "Unknown request"})
                    return
                with desk.mutex:
                    self.reply(200, desk.snapshot())

        def do_POST(self):
            if not self.authenticated():
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 32768:
                    raise ValueError("Invalid request size")
                request = json.loads(self.rfile.read(length))
                value = desk.action(request["action"], request.get("value"), request.get("revision"))
            except (ValueError, KeyError, TypeError, OSError, RuntimeError) as error:
                self.reply(400, {"error": str(error)[:360]})
                return
            self.reply(200, value)

    with desk.mutex:
        desk.enforce()
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        descriptor = BASE / "connection.json"
        data = {"port": server.server_port, "token": token}
        if MAC:
            fresh = BASE / "connection.private"
            atomic(fresh, json.dumps(data))
            os.chown(fresh, int(owner), 0)
            os.chmod(fresh, 0o400)
            os.replace(fresh, descriptor)
        else:
            # The directory is writable only by SYSTEM and administrators.
            atomic(descriptor, json.dumps(data))
            run(str(Path(os.environ["SystemRoot"]) / "System32/icacls.exe"), str(descriptor),
                "/inheritance:r", "/grant:r", "*S-1-5-18:(F)", "*S-1-5-32-544:(F)", "*" + owner + ":(R)")
        Thread(target=desk.watch, daemon=True).start()
        Thread(target=desk.inspect_dns, daemon=True).start()
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("observe", "serve", "remove"))
    parser.add_argument("owner", nargs="?")
    args = parser.parse_args()
    if args.command == "observe":
        print(json.dumps(observe(details=True)))
    elif args.command == "serve":
        if not (MAC or WIN) or not args.owner:
            parser.error("A supported OS and service owner are required")
        serve(args.owner)
    else:
        backend = firewall()
        backend.apply(plan(DEFAULT, {}, "off"))
        backend.remove()


if __name__ == "__main__":
    main()

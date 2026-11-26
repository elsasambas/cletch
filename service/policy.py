import ipaddress
import re
import sys

DEFAULT = {"version": 1, "tunnel": "", "lan": False, "ipv6": True,
           "interval": 3, "endpoint": None, "exceptions": []}
PROBES = {4: ("1.1.1.1", "9.9.9.9"), 6: ("2606:4700:4700::1111", "2620:fe::fe")}
LAN = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16",
       "fc00::/7", "fe80::/10")
IFACE = re.compile(r"[a-zA-Z][a-zA-Z0-9_]{0,14}")


def validate(raw):
    if not isinstance(raw, dict) or type(raw.get("version")) is not int or raw["version"] != 1:
        raise ValueError("Expected a version 1 JSON profile")
    if set(raw) - set(DEFAULT):
        raise ValueError("Profile contains unknown fields")
    profile = {**DEFAULT, **raw}
    tunnel = profile["tunnel"]
    if not isinstance(tunnel, str) or len(tunnel) > 128 or any(ord(c) < 32 for c in tunnel):
        raise ValueError("Invalid interface name")
    if sys.platform == "darwin" and tunnel not in ("", "@wireguard") and not IFACE.fullmatch(tunnel):
        raise ValueError("Invalid macOS interface name")
    if any(type(profile[name]) is not bool for name in ("lan", "ipv6")):
        raise ValueError("Invalid LAN or IPv6 value")
    if type(profile["interval"]) is not int or not 1 <= profile["interval"] <= 30:
        raise ValueError("Watch interval must be between 1 and 30 seconds")
    rules = profile["exceptions"]
    if not isinstance(rules, list) or len(rules) > 32:
        raise ValueError("A maximum of 32 exceptions is supported")
    profile["exceptions"] = [validate_rule(rule) for rule in rules]
    if profile["endpoint"] is not None:
        rule = validate_rule(profile["endpoint"])
        addr = ipaddress.ip_network(rule["network"])
        if addr.num_addresses != 1 or rule["app"]:
            raise ValueError("Enter one IP address and port for the VPN peer")
        if addr.version == 6 and not profile["ipv6"]:
            raise ValueError("IPv6 is disabled and the VPN peer uses IPv6")
        profile["endpoint"] = rule
    return profile


def validate_rule(rule):
    if not isinstance(rule, dict) or set(rule) - {"network", "protocol", "port", "app"}:
        raise ValueError("Invalid filter exception")
    try:
        if not isinstance(rule.get("network"), str) or "%" in rule["network"]:
            raise ValueError
        network = ipaddress.ip_network(rule["network"])
        if not network.prefixlen or network.is_multicast or network.is_loopback:
            raise ValueError
    except ValueError:
        raise ValueError("Enter a unicast IP or a CIDR narrower than the default route")
    if rule.get("protocol") not in ("tcp", "udp") or type(rule.get("port")) is not int or not 1 <= rule["port"] <= 65535:
        raise ValueError("Use TCP or UDP and a port from 1 to 65535")
    app = rule.get("app", "")
    if not isinstance(app, str) or len(app) > 1024 or any(ord(c) < 32 for c in app):
        raise ValueError("Invalid application path")
    if app and (sys.platform != "win32" or not re.fullmatch(r"[a-zA-Z]:\\[^*?]+\.exe", app, re.I)):
        raise ValueError("An app exception requires an absolute Windows EXE path")
    return {"network": str(network), "protocol": rule["protocol"], "port": rule["port"], "app": app}


def selected(profile, observation):
    selected_ids = {}
    for family in (4, 6):
        if family == 6 and not profile["ipv6"]:
            continue
        routes = observation.get("routes", {}).get(str(family), [])
        if len(routes) != len(PROBES[family]) or not routes[0] or len(set(routes)) != 1:
            continue
        for candidate in observation.get("interfaces", []):
            choice = profile["tunnel"]
            trusted = candidate["wireguard"] if choice == "@wireguard" else candidate["id"] == choice
            if trusted and candidate["id"] == routes[0]:
                selected_ids[family] = candidate.get("index", candidate["id"])
    return selected_ids


def plan(profile, observation, mode):
    if mode in ("off", "lock"):
        return {"mode": mode, "interfaces": {}, "lan": [], "rules": []}
    return {
        "mode": "on",
        "interfaces": selected(profile, observation),
        "lan": [cidr for cidr in LAN if profile["lan"] and (profile["ipv6"] or ":" not in cidr)],
        "rules": [rule for rule in [profile["endpoint"], *profile["exceptions"]]
                  if rule and (profile["ipv6"] or ":" not in rule["network"])],
    }

import ipaddress
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "service"))
from desk import Desk
from mac_config import BLOCK, add_anchor
from platforms import WindowsFirewall, mac_interfaces, pf_rules
from policy import DEFAULT, plan, selected, validate


def network(ipv4="utun4", ipv6="en0"):
    return {"interfaces": [{"id": "utun4", "wireguard": True}, {"id": "utun1", "wireguard": False}],
            "routes": {"4": [ipv4, ipv4], "6": [ipv6, ipv6]}}


class FakeFirewall:
    def __init__(self):
        self.target = None
        self.fail_on = False
        self.fail_off = False
        self.ready = True

    def prepare(self):
        pass

    def guard_ready(self):
        if not self.ready:
            raise RuntimeError("synthetic guard unavailable")

    def apply(self, target):
        if target["mode"] == "on" and self.fail_on:
            raise RuntimeError("synthetic firewall error")
        if target["mode"] == "off" and self.fail_off:
            raise RuntimeError("synthetic rollback failure")
        self.target = target

    def verify(self, target):
        if self.target != target:
            raise RuntimeError("synthetic deletion")


class PolicyTests(unittest.TestCase):
    def test_tunnel_requires_both_routes_and_positive_identity(self):
        profile = validate({**DEFAULT, "tunnel": "@wireguard"})
        self.assertEqual(selected(profile, network()), {4: "utun4"})
        self.assertEqual(selected(profile, network("utun1")), {})
        mixed = network()
        mixed["routes"]["4"][1] = "en0"
        self.assertEqual(selected(profile, mixed), {})
        self.assertEqual(selected({**profile, "ipv6": False}, network("utun4", "utun4")), {4: "utun4"})

    def test_ifconfig_requires_up_and_more_than_link_local(self):
        output = """utun0: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1500
	inet6 fe80::1%utun0 prefixlen 64
utun4: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1500
	inet 100.64.1.2 --> 100.64.1.2 netmask 0xffffff00
wg0: flags=8051<UP,POINTOPOINT,RUNNING,MULTICAST> mtu 1400
	inet6 fd00::1 prefixlen 64
tun9: flags=8050<POINTOPOINT,RUNNING,MULTICAST> mtu 1500
	inet 100.64.2.1 --> 100.64.2.1 netmask 0xffffff00
"""
        self.assertEqual([item["id"] for item in mac_interfaces(output)], ["utun4", "wg0"])
        self.assertTrue(mac_interfaces(output)[1]["wireguard"])

    def test_dangerous_and_invalid_profiles(self):
        for rule in [
            {"network": "0.0.0.0/0", "protocol": "udp", "port": 53},
            {"network": "127.0.0.1", "protocol": "udp", "port": 53},
            {"network": "example.com", "protocol": "tcp", "port": 80},
            {"network": "10.0.0.1", "protocol": "tcp; block", "port": 80},
            {"network": "10.0.0.1", "protocol": "tcp", "port": True},
        ]:
            with self.subTest(rule=rule), self.assertRaises(ValueError):
                validate({**DEFAULT, "exceptions": [rule]})
        with self.assertRaises(ValueError):
            validate({**DEFAULT, "endpoint": {"network": "192.0.2.0/24", "protocol": "udp", "port": 51820}})
        with patch("policy.sys.platform", "win32"):
            win = validate({**DEFAULT, "exceptions": [
                {"network": "192.0.2.2", "protocol": "tcp", "port": 443, "app": r"C:\Program Files\Browser\browser.exe"},
            ]})
            self.assertEqual(win["exceptions"][0]["network"], "192.0.2.2/32")

    def test_drop_keeps_only_explicit_exceptions(self):
        endpoint = {"network": "198.51.100.20", "port": 51820, "protocol": "udp"}
        profile = validate({**DEFAULT, "tunnel": "utun4", "endpoint": endpoint})
        down = plan(profile, network("en0"), "on")
        self.assertFalse(down["interfaces"])
        self.assertEqual(ipaddress.ip_network(down["rules"][0]["network"]).num_addresses, 1)
        self.assertIn("out quick inet proto udp to 198.51.100.20/32 port 51820", pf_rules(down))
        self.assertNotIn("on utun4", pf_rules(down))
        locked = plan(profile, network(), "lock")
        self.assertEqual(len(pf_rules(locked).splitlines()), 2)
        self.assertIn("block drop quick all", pf_rules(locked))
        self.assertEqual(WindowsFirewall.payload(locked), "active\n")
        self.assertEqual(WindowsFirewall.payload(plan(profile, {}, "off")), "")

    def test_authoritative_state_transitions_and_restart(self):
        with tempfile.TemporaryDirectory() as path:
            backend = FakeFirewall()
            desk = Desk(Path(path), backend=backend)
            desk.observation = network()
            desk.enforce()
            self.assertEqual(desk.snapshot()["status"], "Exposed")
            desk.action("profile", {**DEFAULT, "tunnel": "utun4"})
            self.assertEqual(desk.action("mode", "on")["status"], "Protected")
            desk.observation = network("en0")
            desk.enforce()
            self.assertEqual(desk.snapshot()["status"], "VPN down")
            desk.observation = network()
            desk.enforce()
            self.assertEqual(desk.snapshot()["status"], "Protected")
            self.assertEqual(desk.action("mode", "lock")["status"], "Emergency lock")
            restarted = Desk(Path(path), backend=backend)
            restarted.enforce()
            self.assertEqual(restarted.snapshot()["status"], "Emergency lock")

    def test_apply_failure_falls_back_without_reporting_protected(self):
        with tempfile.TemporaryDirectory() as path:
            backend = FakeFirewall()
            backend.fail_on = True
            desk = Desk(Path(path), backend=backend)
            desk.observation = network()
            desk.action("profile", {**DEFAULT, "tunnel": "utun4"})
            snapshot = desk.action("mode", "on")
            self.assertEqual(snapshot["status"], "Rules error")
            self.assertTrue(snapshot["lockConfirmed"])
            self.assertEqual(backend.target["mode"], "lock")

    def test_trial_timeout_and_stale_enable_after_recovery(self):
        with tempfile.TemporaryDirectory() as path, patch("desk.TRIAL_SECONDS", 0.04):
            backend = FakeFirewall()
            desk = Desk(Path(path), backend=backend)
            desk.observation = network()
            desk.action("profile", {**DEFAULT, "tunnel": "utun4"})
            before = desk.snapshot()["revision"]
            self.assertEqual(desk.action("trial", "on", before)["status"], "Protected")
            self.assertTrue(desk.deadline_file.exists())
            self.assertTrue(backend.target["temporary"])
            self.assertEqual(desk.mode, "off")
            desk.timer.join(1)
            self.assertFalse(desk.deadline_file.exists())
            self.assertIsNone(desk.trial)
            self.assertEqual(backend.target["mode"], "off")
            with self.assertRaises(ValueError):
                desk.action("mode", "on", before)

    def test_trial_failure_retains_failsafe_if_rules_cannot_be_removed(self):
        with tempfile.TemporaryDirectory() as path:
            backend = FakeFirewall()
            desk = Desk(Path(path), backend=backend)
            snapshot = desk.action("trial", "lock")
            backend.fail_off = True
            desk.expire_trial(snapshot["trial"]["id"])
            self.assertTrue(desk.deadline_file.exists())
            self.assertEqual(desk.snapshot()["status"], "Rules error")
            backend.fail_off = False
            restarted = Desk(Path(path), backend=backend)
            restarted.enforce()
            self.assertEqual(restarted.snapshot()["status"], "Exposed")
            self.assertFalse(desk.deadline_file.exists())

    def test_trial_never_applies_without_independent_recovery(self):
        with tempfile.TemporaryDirectory() as path:
            backend = FakeFirewall()
            desk = Desk(Path(path), backend=backend)
            desk.enforce()
            backend.ready = False
            with self.assertRaises(RuntimeError):
                desk.action("trial", "lock")
            self.assertFalse(desk.deadline_file.exists())
            self.assertEqual(backend.target["mode"], "off")

    def test_pf_config_only_adds_the_owned_block(self):
        original = (b'# host config\n'
                    b'nat-anchor "com.apple/*"\nanchor "com.apple/*"\n'
                    b'load anchor "com.apple" from "/etc/pf.anchors/com.apple"\n')
        changed = add_anchor(original)
        self.assertEqual(changed.replace(BLOCK, b""), original)
        self.assertEqual(add_anchor(changed), changed)
        with self.assertRaises(RuntimeError):
            add_anchor(b"set skip on en0\n" + original)

    def test_temporary_network_cut_restores_prior_mode(self):
        with tempfile.TemporaryDirectory() as path:
            backend = FakeFirewall()
            probed = []
            def probe():
                probed.append(backend.target["mode"])
                reach = backend.target["mode"] != "lock"
                return {"4": reach, "6": False}
            desk = Desk(Path(path), backend=backend, probe=probe)
            desk.enforce()
            desk.action("test", None)
            deadline = time.monotonic() + 2
            while not desk.test_result and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertEqual(probed, ["off", "lock", "off"])
            self.assertEqual(desk.snapshot()["testResult"]["during"], {"4": False, "6": False})


if __name__ == "__main__":
    unittest.main()

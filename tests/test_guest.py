from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def wg_config(extra="", endpoint="192.0.2.8:51820"):
    key = "A" * 43 + "="
    return f"""[Interface]
PrivateKey = {key}
Address = 10.44.0.2/32
DNS = 10.44.0.1
{extra}
[Peer]
PublicKey = {key}
Endpoint = {endpoint}
AllowedIPs = 0.0.0.0/0
"""


@unittest.skipIf(sys.platform == "win32", "Linux guest helper unit tests")
class GuestTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guest = runpy.run_path(str(ROOT / "guest/cletch-guest"))

    def test_full_tunnel_profile_requires_numeric_endpoint_and_rejects_shell_hooks(self):
        parse = self.guest["parse_config"]
        peer = parse(wg_config(), 1400)
        self.assertEqual(peer.mtu, 1400)
        self.assertEqual(peer.families, {4})
        self.assertNotIn("DNS", peer.config)
        self.assertIn("PersistentKeepalive = 25", peer.config)
        with self.assertRaises(ValueError):
            parse(wg_config(extra="PostUp = touch /tmp/risky"))
        with self.assertRaises(ValueError):
            parse(wg_config(endpoint="vpn.example:51820"))
        with self.assertRaises(ValueError):
            parse(wg_config().replace("0.0.0.0/0", "10.0.0.0/8"))

    def test_inner_socket_is_created_in_outer_namespace(self):
        namespace = self.guest["create_hop"].__globals__
        peer = self.guest["parse_config"](wg_config())
        calls = []
        def mocked(*args, **kwargs):
            calls.append((args, kwargs))
            return ""
        with patch.dict(namespace, {"command": mocked}):
            self.guest["create_hop"]("cletch-hop", "cletch-app", "cletch1", peer)
        self.assertEqual(calls[0][0], ("ip", "-n", "cletch-hop", "link", "add", "cletch1", "type", "wireguard"))
        self.assertEqual(calls[1][0], ("ip", "-n", "cletch-hop", "link", "set", "cletch1", "netns", "cletch-app"))
        self.assertEqual(calls[2][0], ("ip", "netns", "exec", "cletch-app", "wg", "setconf", "cletch1", "/dev/stdin"))
        self.assertIn("PrivateKey", calls[2][1]["data"])
        self.assertEqual(calls[-1][0], ("ip", "-n", "cletch-app", "-4", "route", "replace", "default", "dev", "cletch1"))

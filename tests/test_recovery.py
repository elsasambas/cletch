import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/mac-recover.sh"
BASE = "/Library/PrivilegedHelperTools/PrivacyDesk"


@unittest.skipUnless(sys.platform == "darwin", "macOS recovery shell tools")
class MacRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.base = root / "installed"
        self.base.mkdir()
        self.conf = root / "pf.conf"
        self.log = root / "commands"
        self.rules = root / "rules"
        self.rules.write_text('block drop quick all label "pd-0123456789abcdef01234567-0"\n')
        self.boot = self.base / "boot.pf"
        self.boot.write_text("block all")
        self.deadline = self.base / "trial.deadline"
        self.plist = root / "local.privacydesk.helper.plist"
        self.guard = root / "local.privacydesk.recovery.plist"
        self.plist.touch()
        self.guard.touch()
        self.running = root / "running"
        self.running.touch()
        self.fake = root / "fake"
        self.fake.write_text('''#!/bin/sh
cmd="$(basename "$0")"
printf '%s %s\\n' "$cmd" "$*" >> "$PD_FAKE/commands"
case "$cmd:$*" in
    launchctl:print*) test -f "$PD_FAKE/running";;
    launchctl:bootout*) rm -f "$PD_FAKE/running";;
    pfctl:'-a privacy-desk -s rules') cat "$PD_FAKE/rules";;
    pfctl:'-a privacy-desk -F rules') test ! -e "$PD_FAKE/running" && : > "$PD_FAKE/rules";;
    pfctl:'-s info') echo 'Status: Enabled';;
    sysctl:*) echo 'test-boot';;
esac
''')
        self.fake.chmod(0o755)
        for tool in ("launchctl", "pfctl", "sysctl"):
            (root / tool).symlink_to(self.fake)
        self.script = root / "recover.sh"
        patched = SCRIPT.read_text().replace('$(id -u)', '0')
        replacements = {
            BASE: str(self.base),
            BASE.replace("/", r"\/"): str(self.base).replace("/", r"\/"),
            "/Library/LaunchDaemons/": str(root) + "/",
            "/etc/pf.conf": str(self.conf),
            "/etc/.privacydesk-uninstall.": str(root / ".privacydesk-uninstall."),
            "/bin/launchctl": str(root / "launchctl"),
            "/sbin/pfctl": str(root / "pfctl"),
            "/usr/sbin/sysctl": str(root / "sysctl"),
        }
        for old, new in replacements.items():
            patched = patched.replace(old, new)
        self.script.write_text(patched)
        self.env = {**os.environ, "PD_FAKE": str(root)}
        self.original = '# someone else\nanchor "com.apple/*"\n# later edit\n'
        self.conf.write_text(self.original.replace('# later edit\n',
            '# Privacy Desk\nanchor "privacy-desk" quick\n'
            f'load anchor "privacy-desk" from "{self.boot}"\n# End Privacy Desk\n# later edit\n'))

    def run_recovery(self, action, expected=0):
        result = subprocess.run(("/bin/sh", str(self.script), action), env=self.env, capture_output=True, text=True)
        self.assertEqual(result.returncode, expected, (result.stdout, result.stderr))

    def test_offline_uninstall_does_not_reload_the_main_filters(self):
        (self.base / "pf.token").write_text("test-boot 123")
        self.run_recovery("uninstall")
        self.assertEqual(self.conf.read_text(), self.original)
        self.assertFalse(self.plist.exists())
        self.assertFalse(self.guard.exists())
        self.assertFalse(self.base.exists())
        self.assertEqual(self.rules.read_text(), "")
        log = self.log.read_text()
        self.assertIn("pfctl -X 123", log)
        self.assertNotIn("pfctl -f ", log)
        self.assertNotIn("pfctl -d", log)

    def test_guard_only_runs_after_deadline_and_leaves_profile_intact(self):
        config = self.base / "settings.json"
        config.write_text('{"mode":"off"}')
        self.deadline.write_text(f"{int(time.time()) + 120}\n")
        self.run_recovery("guard")
        self.assertTrue(self.running.exists())
        self.assertTrue(self.rules.read_text())
        self.deadline.write_text("1\n")
        self.run_recovery("guard")
        self.assertFalse(self.running.exists())
        self.assertEqual(self.rules.read_text(), "")
        self.assertEqual(self.boot.read_text(), "")
        self.assertFalse(self.deadline.exists())
        self.assertTrue(config.exists())

    def test_foreign_rules_are_never_flushed(self):
        self.rules.write_text('block drop quick all label "foreign"\n')
        self.run_recovery("rollback", 1)
        self.assertIn("foreign", self.rules.read_text())
        self.assertNotIn("-F rules", self.log.read_text())

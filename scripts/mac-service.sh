#!/bin/sh
set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 022
BASE=/Library/PrivilegedHelperTools/PrivacyDesk
PLIST=/Library/LaunchDaemons/local.privacydesk.helper.plist
GUARD=/Library/LaunchDaemons/local.privacydesk.recovery.plist
LABEL=local.privacydesk.helper
RECOVERY=local.privacydesk.recovery
HERE="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
ACTION=${1:-install}
OWNER=${2:-${SUDO_UID:-}}

test "$(id -u)" -eq 0 || { echo 'Run with sudo'; exit 1; }
case "$ACTION" in
    rollback|uninstall) exec /bin/sh "$HERE/mac-recover.sh" "$ACTION";;
    install) ;;
    *) echo 'Expected install, rollback or uninstall'; exit 1;;
esac
case "$OWNER" in ''|*[!0-9]*|0) echo 'Missing user UID'; exit 1;; esac
/usr/bin/python3 -I -c 'import sys; raise SystemExit(sys.version_info < (3, 9))'
if [ -f "$PLIST" ] || [ -e "$BASE/settings.json" ] || [ -e "$BASE/boot.pf" ]; then
    /bin/sh "$HERE/mac-recover.sh" rollback
fi
/usr/bin/install -d -o root -g wheel -m 0755 "$BASE"
/usr/bin/install -o root -g wheel -m 0644 /dev/null "$BASE/boot.pf"
/usr/bin/install -o root -g wheel -m 0755 "$HERE/mac-recover.sh" "$BASE/recover.sh"
for file in desk.py platforms.py policy.py mac_config.py; do
    /usr/bin/install -o root -g wheel -m 0644 "$HERE/../service/$file" "$BASE/$file"
done

/usr/bin/python3 -I - "$PLIST" "$GUARD" "$BASE" "$LABEL" "$RECOVERY" "$OWNER" <<'PY'
import os
import plistlib
import sys

main, guard, base, label, recovery, owner = sys.argv[1:]
jobs = {
    main: dict(Label=label,
               ProgramArguments=["/usr/bin/python3", "-E", "-s", base + "/desk.py", "serve", owner],
               KeepAlive=True, ThrottleInterval=3, StandardErrorPath=base + "/helper.log"),
    guard: dict(Label=recovery, ProgramArguments=["/bin/sh", base + "/recover.sh", "guard"],
                StartInterval=5, StandardErrorPath=base + "/recovery.log"),
}
for path, job in jobs.items():
    with open(path + ".new", "wb") as result:
        plistlib.dump(dict(job, RunAtLoad=True), result)
    os.chmod(path + ".new", 0o644)
    os.replace(path + ".new", path)
PY
if /bin/launchctl print "system/$RECOVERY" >/dev/null 2>&1; then /bin/launchctl bootout "system/$RECOVERY"; fi
/bin/launchctl enable "system/$RECOVERY"
/bin/launchctl bootstrap system "$GUARD"
/bin/launchctl enable "system/$LABEL"
/bin/launchctl bootstrap system "$PLIST"

#!/bin/sh
set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 022
BASE=/Library/PrivilegedHelperTools/PrivacyDesk
JOB=system/local.privacydesk.helper
GUARD=system/local.privacydesk.recovery
PLIST=/Library/LaunchDaemons/local.privacydesk.helper.plist
GUARD_PLIST=/Library/LaunchDaemons/local.privacydesk.recovery.plist
CONF=/etc/pf.conf

[ "$(id -u)" -eq 0 ] || { echo 'Run this script with sudo'; exit 1; }
stop_job() {
    /bin/launchctl disable "$1"
    if /bin/launchctl print "$1" >/dev/null 2>&1; then
        /bin/launchctl bootout "$1"
    fi
    if /bin/launchctl print "$1" >/dev/null 2>&1; then
        echo "Could not stop $1" >&2
        return 1
    fi
}

action=${1:-rollback}
case "$action" in
    guard)
        [ -f "$BASE/trial.deadline" ] || exit 0
        read -r deadline < "$BASE/trial.deadline" || exit 0
        case "$deadline" in ''|*[!0-9]*) exit 1;; esac
        [ "$(date +%s)" -ge "$deadline" ] || exit 0
        [ "$(cat "$BASE/trial.deadline" 2>/dev/null || true)" = "$deadline" ] || exit 0
        ;;
    rollback|uninstall)
        if [ ! -d "$BASE" ] && [ ! -f "$PLIST" ] && [ ! -f "$GUARD_PLIST" ] &&
           ! grep -Fxq "load anchor \"privacy-desk\" from \"$BASE/boot.pf\"" "$CONF"; then
            echo 'The cletch service and its PF entry are absent'
            exit 0
        fi
        ;;
    *) echo 'Expected rollback or uninstall'; exit 1;;
esac

# Stop the writer before removing its kernel rules and prevent it from returning at boot.
[ ! -d "$BASE" ] || touch "$BASE/suspended"
stop_job "$JOB"
if [ -d "$BASE" ]; then
    : > "$BASE/boot.pf"
fi
live="$(/sbin/pfctl -a privacy-desk -s rules)"
if [ -n "$live" ]; then
    if printf '%s\n' "$live" | grep -Evq 'label "pd-[0-9a-f]{24}-[0-9]+"'; then
        echo 'Unrelated PF rules found in the privacy-desk anchor. Scoped rollback stopped.' >&2
        exit 1
    fi
    /sbin/pfctl -a privacy-desk -F rules
fi
[ -z "$(/sbin/pfctl -a privacy-desk -s rules)" ] || { echo 'cletch rules are still loaded' >&2; exit 1; }

if [ -f "$BASE/pf.token" ]; then
    boot="$(/usr/sbin/sysctl -n kern.bootsessionuuid 2>/dev/null ||
        /usr/sbin/sysctl -n kern.boottime | /usr/bin/sed -En 's/.*sec = ([0-9]+),.*/\1/p')"
    # A token from an earlier boot does not identify this application's PF reference.
    saved="$(/usr/bin/awk '{print $1}' "$BASE/pf.token")"
    token="$(/usr/bin/awk '{print $2}' "$BASE/pf.token")"
    case "$token" in ''|*[!0-9]*) token='';; esac
    pf_status="$(/sbin/pfctl -s info)"
    if [ -n "$token" ] && [ "$boot" = "$saved" ] && printf '%s\n' "$pf_status" | grep -Eq '^Status:[[:space:]]+Enabled'; then
        /sbin/pfctl -X "$token" || echo 'Rules removed. Could not release the PF enable reference.' >&2
    fi
    /bin/rm -f "$BASE/pf.token"
fi
/bin/rm -f "$BASE/trial.deadline" "$BASE/connection.json"
echo 'cletch rules removed. Background service stopped.'

if [ "$action" = uninstall ]; then
    stop_job "$GUARD"
    # Remove the exact block this app wrote. Preserve other changes and live PF rules.
    temp="$(mktemp /etc/.privacydesk-uninstall.XXXXXX)"
    trap 'rm -f "$temp"' EXIT
    cp -p "$CONF" "$temp"
    /usr/bin/perl -0777 -pe 's/^# Privacy Desk\nanchor "privacy-desk" quick\nload anchor "privacy-desk" from "\/Library\/PrivilegedHelperTools\/PrivacyDesk\/boot\.pf"\n# End Privacy Desk\n//m' "$CONF" > "$temp"
    if grep -Fxq "load anchor \"privacy-desk\" from \"$BASE/boot.pf\"" "$temp"; then
        echo 'Rules removed. The cletch entry in pf.conf was edited and needs manual review.' >&2
        exit 1
    fi
    if ! cmp -s "$CONF" "$temp"; then
        /sbin/pfctl -n -f "$temp"
        mv -f "$temp" "$CONF"
    fi
    /bin/rm -f "$PLIST" "$GUARD_PLIST"
    /bin/rm -rf "$BASE"
    echo 'cletch service and recovery job removed.'
fi

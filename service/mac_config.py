"""Prepare the macOS PF entry point only when protection is explicitly enabled."""
import os
from pathlib import Path
import re
import tempfile

BLOCK = (
    b"# Privacy Desk\n"
    b'anchor "privacy-desk" quick\n'
    b'load anchor "privacy-desk" from "/Library/PrivilegedHelperTools/PrivacyDesk/boot.pf"\n'
    b"# End Privacy Desk\n"
)


def add_anchor(source):
    clean = source.replace(BLOCK, b"")
    apple = re.search(rb'^anchor "com\.apple/\*"[ \t]*$', clean, re.M)
    if not apple:
        raise RuntimeError("The Apple filter entry point is missing from pf.conf")
    prefix = clean[:apple.start()]
    if re.search(rb"^\s*(?:pass|block|match|anchor|antispoof|include)\b", prefix, re.M) or re.search(rb"^\s*set\s+skip\b", clean, re.M):
        raise RuntimeError("pf.conf has rules before the Apple anchor or contains set skip")
    return prefix + BLOCK + clean[apple.start():]


def prepare_anchor(run, before_reload):
    config = Path("/etc/pf.conf")
    source = config.read_bytes()
    updated = add_anchor(source)
    if not before_reload():
        raise RuntimeError("Active custom PF rules detected. The main ruleset was left intact.")
    with tempfile.NamedTemporaryFile(dir=config.parent, prefix=".privacydesk-", delete=False) as temp:
        temp.write(updated)
    path = Path(temp.name)
    try:
        os.chmod(path, config.stat().st_mode & 0o777)
        run("/sbin/pfctl", "-n", "-f", str(path))
        if config.read_bytes() != source or not before_reload():
            raise RuntimeError("PF configuration changed. Check it before enabling cletch.")
        run("/sbin/pfctl", "-f", str(path))
        os.replace(path, config)
    finally:
        path.unlink(missing_ok=True)

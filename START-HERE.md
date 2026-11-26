# cletch — terminal quick start

This package includes Calculator.app, the complete source in cletch-source.zip,
and the detailed README.md. Use the package matching your Mac: arm64 for Apple
silicon, x86_64 for Intel. macOS 12 or newer is required.

## 1. Open the app

In the ordinary macOS Terminal, type cd followed by a space, drag this extracted
folder into Terminal, then press Enter. Paste these commands one line at a time:

```sh
pwd
uname -m
sw_vers -productVersion
codesign --verify --deep --strict "./Calculator.app"
open "./Calculator.app"
```

A successful codesign verification may print nothing. Opening the app does not
install a firewall or enable a kill switch. The app is ad-hoc signed and is not
notarized by Apple. If macOS blocks it, inspect the download and signature, then
use the normal Privacy & Security / Open Anyway flow for this trusted build.

## 2. Enter cletch

In the Calculator window:
1. Press AC.
2. Type 198+304, then press = or Enter.
3. Type +600/4, then press = or Enter.
4. In the sign-in window, type cletch, then press Enter.
5. Enter your local password. On the first launch, create and confirm a password
   containing at least 10 characters.

In the INNER cletch console, enter:

```text
help
status
net paths
```

These are app commands. Enter them inside cletch, not in macOS Terminal.
Use manual inside cletch to open the detailed README.

## 3. Optional service setup

In ordinary macOS Terminal:

```sh
xcode-select -p
/usr/bin/python3 --version
```

The service needs Apple Command Line Tools and Python 3.9 or later.
If tools are missing:

```sh
xcode-select --install
```

Complete Apple's installation dialog before continuing.

In the INNER cletch console:

```text
service install
vpn list
```

Approve the system administrator prompt. Connect your own VPN and select the
interface shown by vpn list. The following is an example: replace utun4 with
your VPN interface before entering it:

```text
vpn select utun4
```

Set your real VPN SERVER IP, protocol and port with:
allow endpoint SERVER_IP udp SERVER_PORT
Do not type SERVER_IP or SERVER_PORT literally. Get the values from your VPN
client configuration. For TCP, replace udp with tcp.

Then, inside cletch:

```text
allow show
vpn trial
```

This trial ends after 60 seconds. Connections may break during the trial.
Type recover to end it early. The separate OS recovery job is a backup if the
watchdog hangs. The normal retry interval is about five seconds on macOS.

## 4. Offline recovery in ordinary Terminal

This works without internet and without unlocking the Calculator:

```sh
sudo /bin/sh /Library/PrivilegedHelperTools/PrivacyDesk/recover.sh rollback
```

Enter your Mac administrator password. Terminal hides password characters.

To remove the service and its two background jobs:

```sh
sudo /bin/sh /Library/PrivilegedHelperTools/PrivacyDesk/recover.sh uninstall
```

If the installed recovery file is absent, cd to this package folder and run:

```sh
sudo /bin/sh "./Calculator.app/Contents/Resources/app/scripts/mac-recover.sh" rollback
```

Recovery only removes this application's rules. Another VPN or firewall may
need its own recovery. Restart interrupted applications or the VPN client.

## 5. Troubleshooting

- "No such file or directory": run pwd and ls. cd to the folder containing
  Calculator.app, or drag that folder into Terminal after typing cd and a space.
- Wrong architecture / "Bad CPU type": compare uname -m with the archive label.
  Intel needs x86_64, Apple silicon needs arm64.
- "Command not found" for vpn or recover: those short commands go in the INNER
  cletch console. Use the full sudo recovery command in ordinary Terminal.
- Python missing or older than 3.9: install/update Apple Command Line Tools.
  Check /usr/bin/python3 --version again. The UI can run before service setup.
- VPN disappeared from vpn list: connect it first and rerun vpn list. An utun
  name can change after reconnect. Select its current interface.
- Lookup off: use ip watch on inside cletch. This sends public-IP queries to
  ipwho.is. Use ip watch off to stop. Other diagnostics are local.
- Network stopped: use the offline recovery above and restart your VPN client.
  The normal app launch does not enable filtering.
- Service or PF error: inspect the logs with the following read-only commands
  in ordinary Terminal:

```sh
sudo tail -n 60 /Library/PrivilegedHelperTools/PrivacyDesk/helper.log
sudo launchctl print system/local.privacydesk.helper
sudo launchctl print system/local.privacydesk.recovery
sudo /sbin/pfctl -a privacy-desk -s rules
```

## 6. Source and advanced features

To unpack the complete source:

```sh
ditto -x -k "./cletch-source.zip" "./source"
open "./source/cletch-source/README.md"
```

Read README.md for SSH keys, SOCKS and TCP forwarding, the Linux guest double-hop
helper, Windows builds, DNS and browser checks, and limitations. The full router
to guest VPN chain requires your own configured router, VPN peers, and Linux VM.

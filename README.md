# cletch v2.08upt.full build

[Download the ready-to-run Mac packages](https://github.com/elsasambas/cletch/releases/tag/v2.08upt.full) · [Copy-and-paste Terminal download](DOWNLOAD.md) · [Quick start](START-HERE.md)

cletch is a local command console for VPN egress control, connection diagnostics, and OpenSSH forwards. On macOS it opens as **Calculator.app**, using the icon file from the Calculator shipped with the Mac that built the bundle. Its own bundle identifier, service, and files are separate from Apple's Calculator. The inner console is in English. Standard macOS authorization dialogs follow the system language.

## Start here on macOS

Choose the archive for your processor. Apple silicon uses **arm64**. Intel uses **x64**. This build requires macOS 12 Monterey or newer. Check with:

```sh
uname -m
sw_vers -productVersion
```

Extract the ZIP. Keep this Calculator in a personal folder so you can distinguish it from the system app. From the folder containing the extracted bundle, run:

```sh
open "./Calculator.app"
```

The bundled app is locally ad-hoc signed. It has no Apple notarization. If Gatekeeper blocks it, inspect the signature and origin and use the normal macOS **Open Anyway** flow only for the build you trust. Do not turn off Gatekeeper.

```sh
codesign --verify --deep --strict "./Calculator.app"
file "./Calculator.app/Contents/MacOS/Electron"
```

1. Enter `198 + 304` and press `=` or Enter.
2. Enter `+ 600 / 4` and press `=` or Enter.
3. In the local sign-in console, type `cletch`. Create a password of at least 10 characters on first use. Upgrades reuse the earlier local password. The password never goes to the network or to sudo.
4. Inside cletch, start with `help`, `status`, and `net paths`. Opening the calculator and console requires no service and does not change network settings. The console recognizes cletch commands and never evaluates a shell expression.

### Install on a fresh Intel or Apple silicon Mac

In the standard macOS Terminal, check the Command Line Tools and Python first:

```sh
xcode-select -p
/usr/bin/python3 --version
```

If the tools are missing, run `xcode-select --install`, finish Apple's installer, then repeat both checks. cletch needs Python 3.9 or later for the system service. Systems with older Apple tools need a supported Apple Python or a compatible macOS update. The Calculator and local OS counters can open without installing the service.

In the internal console, run `service install` and approve the system authorization dialog. The filter starts off. Connect your VPN and run `vpn list`. Choose the actual interface, for example `vpn select utun4`. `vpn select wireguard` requires a confirmed WireGuard adapter. If the provider uses anonymous utun names, select the known interface manually. An interface name may change after reconnecting.

Set the VPN client's numeric **server** IP, transport and port so its encrypted packets can leave through the underlay and it can reconnect. Get those values from the VPN client or its profile.

```text
allow endpoint 203.0.113.7 udp 51820
allow show
vpn trial
```

The example IP is reserved for documentation. Substitute your real VPN endpoint. A VPN service may additionally require DNS or HTTPS for authentication and discovery. Make exceptions narrowly and review them with `allow show`.

**First trial.** Run `vpn trial` for 60 seconds. Type `recover` anytime. The trial returns to filter off when it ends, including when the console has been closed. A second scheduler job can remove ownership-scoped rules if the watchdog hangs. `vpn test` starts with the filter off and briefly checks whether IPv4 and IPv6 are blocked and restored. It makes TCP requests to Cloudflare's 1.1.1.1 and 2606:4700:4700::1111 on port 443. `vpn on` enables persistent protection. `vpn lock` from filter off is a timed emergency lock. During an existing trial it keeps that trial's deadline.

## Internal command reference

| Commands | Effect |
|---|---|
| `help`, `manual`, `clear` | List commands, open this README, or clear the console |
| `status`, `events` | Verified filter status, watchdog events and errors |
| `service install`, `service uninstall` | Install or remove cletch's service and recovery job with OS authorization |
| `vpn list`, `vpn select INTERFACE`, `vpn select wireguard` | Discover and select a VPN candidate |
| `vpn trial`, `vpn on`, `vpn off`, `vpn lock`, `vpn test` | Timed filter, persistent filter, off, emergency block, or disconnect/recovery test |
| `recover`, `recover copy`, `recover force` | Remove rules, copy the offline command, or run the independent recovery immediately |
| `allow endpoint IP tcp\|udp PORT`, `allow endpoint clear` | Manage the VPN peer exception |
| `allow lan on\|off`, `allow show`, `allow remove NUMBER` | Toggle private/link-local ranges or edit numbered exceptions |
| `allow add IP_OR_CIDR tcp\|udp PORT [ABSOLUTE_EXE_PATH]` | Add an explicit bypass. The optional application path applies to Windows |
| `profile show`, `profile import`, `profile export` | Inspect, load, or export a version 1 JSON profile |
| `profile ipv6 on\|off`, `profile interval SECONDS` | Tunnel IPv6 permission and watchdog wait (1–30 seconds) |
| `net paths`, `net flows on\|off` | OS path and interfaces, or local established TCP endpoint display |
| `ip watch on\|off`, `ip now` | Opt in or out of public IPv4/IPv6 lookup, or request a refresh |
| `browser open`, `browser show`, `browser stop` | Open a loopback report in the default browser, view its latest signals, or stop the listener |
| `dns`, `check dns`, `check webrtc` | Show OS DNS routes or open an external browser check |
| `guide`, `guide done ITEM`, `guide undo ITEM` | Local checklist. Items are `disk`, `dns`, `webrtc`, `firewall`, `signal` |
| `ssh socks NAME USER@HOST SSH_PORT LOCAL_PORT [KEY]` | Start an OpenSSH SOCKS proxy on loopback |
| `ssh forward NAME USER@HOST SSH_PORT LOCAL_PORT REMOTE_HOST REMOTE_PORT [KEY]` | Start a local TCP forward via the SSH server |
| `ssh list`, `ssh stop NAME`, `ssh stop-all` | Inspect or stop this session's managed tunnels |
| `layers status` | Inspect the host side of the layered route |
| `layers guest status\|up\|down\|probe USER@HOST SSH_PORT [KEY]` | Inspect, start, stop, or probe the two-hop Linux guest stack after guest setup |

Use double or single quotes around arguments with spaces. Enter one command per line. Up/Down walk session history and Tab completes a visible command prefix. The console and tunnel list are session-local. The profile contains addresses and exceptions, so review it before sharing.

## What the live instruments measure

- **Live stream.** OS byte counter deltas per interface (about every three seconds on macOS and eight on Windows), route changes and policy status. `net flows on` adds established TCP endpoints available to the current account. It does not capture packets, URLs, UDP destinations, or process contents. With a VPN, interface totals at different levels can count the same traffic as both plaintext inside the VPN and ciphertext outside it.
- **Connection.** Local addresses, the OS default gateway, the interfaces chosen for the app's two route samples per address family, system DNS, and public IPv4/IPv6 when available. The default interface and the path to the VPN endpoint may differ. The host cannot infer the router's upstream VPN from its own route table.
- **Public lookup.** `ip watch on` sends HTTPS queries to ipwho.is through the current host paths about every two minutes while the console is visible. It may refresh earlier after route changes. The provider sees each reachable exit IP. ISP, ASN and geolocation are database estimates for the exit and may belong to a VPN provider. The feature starts off in every session and retains results in memory. [ipwho.is API](https://ipwhois.io/documentation)
- **Browser.** `browser open` opens a loopback page in the default browser. Open the same URL in another browser/profile if you want that browser measured. The app receives UA, platform, language, display, timezone, WebGL and canvas sample data over loopback while the tab is visible. There is no upstream fingerprint submission. Browser signal values can differ by profile, privacy settings, extensions, browser window, or browser proxy. External DNS/WebRTC checks see your browser's connection and address as with any external website.
- **Status.** `Protected` verifies filter rules and selected routes. It does not prove an authenticated remote VPN handshake, privacy against a device administrator, or anonymity. Local DNS inspection is a routing hint. It cannot prove a browser's actual DoH or WebRTC behavior.

## OpenSSH forwarding

macOS includes the client. On Windows run `Get-Command ssh` in ordinary PowerShell and install the Windows OpenSSH Client feature if needed. The built-in tool uses the system executable with batch key authentication, strict host-key checking, no local shell or SSH config aliases, and loopback-only listeners. Set up a key or agent and verify the server host-key fingerprint separately first.

In the standard terminal, substitute your real account and host:

```sh
ssh-keygen -t ed25519
ssh -o StrictHostKeyChecking=ask -p 22 user@your-server.example
```

Compare the displayed fingerprint against the server's trusted admin console before accepting it. Add your **public** key to that account's authorized keys. With encrypted private keys, use your normal agent (`ssh-add ~/.ssh/id_ed25519`).

Inside cletch:

```text
ssh socks work user@your-server.example 22 1080
ssh forward test user@your-server.example 22 8080 127.0.0.1 80
ssh list
ssh stop test
ssh stop-all
```

Use `socks5h://127.0.0.1:1080` for tools that support it, so their destination names resolve through the SSH server. Point only the apps you intend to proxy at the listener. SSH follows the host's routing and filter policy. A cletch forward does not grant an exception, change system DNS, or override another VPN. cletch closes the managed SSH sessions when its console closes. Existing SSH tunnels from other apps and terminals are outside its control.

## Router VPN + Mac VPN + two Linux guest hops

The supported layout is a router you already operate, an ordinary VPN client on the Mac and a Linux guest with two full-tunnel WireGuard peers. Set up and verify in that order. The router's WAN/VPN and hypervisor behavior depend on their configuration. There is no portable way to manage or attest to every router remotely.

1. Confirm the router's own VPN client is active using its management console. Check its guest/LAN routing if clients should use different WANs.
2. Connect the Mac's VPN, set the numeric **Mac VPN** server exception in cletch, and verify the route with `status`, `net paths`, and `layers status`. Start with `vpn trial` to confirm this client works without an unintended direct exit. Use `ip watch on` when you want to compare the Mac's visible exit.
3. Put the VM on a user-mode NAT adapter so VM connections originate as host application sockets and use the host routing policy. For UTM with QEMU, use **Emulated VLAN**. Bridged guests have independent network paths and are outside this supported layout. If enabling the host filter drops guest connectivity, first recover and confirm the adapter mode. [UTM networking](https://docs.getutm.app/settings-qemu/devices/network/network/)
4. In the Linux guest, install Python 3.9+, iproute2, WireGuard tools and curl. On Debian/Ubuntu:

```sh
sudo apt-get update
sudo apt-get install iproute2 wireguard-tools curl python3
sudo install -o root -g root -m 0755 ./cletch-guest /usr/local/sbin/cletch-guest
sudo install -d -o root -g root -m 0700 /etc/cletch
sudo install -o root -g root -m 0600 ~/outer.conf /etc/cletch/guest-outer.conf
sudo install -o root -g root -m 0600 ~/inner.conf /etc/cletch/guest-inner.conf
```

Copy the included `guest/cletch-guest` to the guest before installing it. In a Mac bundle it is in `Calculator.app/Contents/Resources/app/guest/`. Treat both WireGuard configs as credentials; use the providers' real keys, addresses and numeric endpoints. The guest helper accepts one `[Interface]` and one `[Peer]` per file. Each needs IPv4 `Address` and `AllowedIPs = 0.0.0.0/0`. To enable IPv6 on a hop, add a tunnel IPv6 address and `::/0` together. Keep `DNS` in the inner file as a numeric reachable resolver. The default outer/inner MTUs are 1400/1280. Remove wg-quick hooks and custom policy directives from the helper's copies. It creates its own routes and resolver mounts and never runs profile shell hooks.

```sh
sudo /usr/local/sbin/cletch-guest up
sudo /usr/local/sbin/cletch-guest status
sudo /usr/local/sbin/cletch-guest probe
sudo /usr/local/sbin/cletch-guest run -- curl -fsS https://ipwho.is/
sudo /usr/local/sbin/cletch-guest down
```

WireGuard's outer guest interface is moved into the first namespace with its encrypted socket remaining in the guest's base namespace. The inner guest interface is moved into the final namespace with its encrypted socket rooted in the first one. This keeps both routing tables separate and gives programs launched with `run` only the inner default route. Programs started normally in the VM are outside that isolated namespace. Launch a new browser process/profile if testing a browser; an existing browser instance can accept requests over its existing local IPC and bypass namespace isolation. `probe` sends an opt-in IP lookup from the final namespace, then `status` shows both last handshake times. [WireGuard namespace routing](https://www.wireguard.com/netns/)

Optional remote control from cletch requires guest SSH access with a verified host key. Prefer a local hypervisor port forward on 127.0.0.1. If you use a host-only address, explicitly scope the Mac firewall exception to that guest address and SSH port. For passwordless remote lifecycle commands, use `sudo visudo -f /etc/sudoers.d/cletch-guest` inside the guest. Substitute the actual SSH user for `alice`:

```sudoers
alice ALL=(root) NOPASSWD: /usr/local/sbin/cletch-guest status, /usr/local/sbin/cletch-guest up, /usr/local/sbin/cletch-guest down, /usr/local/sbin/cletch-guest probe
```

Then run `layers guest up alice@127.0.0.1 2222`, `layers guest probe alice@127.0.0.1 2222` and `layers guest status alice@127.0.0.1 2222`. Port 2222 is an example. The remote tool cannot run arbitrary shell commands. `layers guest down alice@127.0.0.1 2222` removes the owned guest interfaces. You can always run the same `down` in the guest console.

### Verify each layer before trusting it

- Disconnect only the **inner** guest peer, or use a deliberately incorrect test inner endpoint. `run` applications should lose internet while the guest's base network still works. A new UDP application and a fresh DNS query should both fail inside the final namespace.
- Stop the host VPN during a timed cletch trial, verify the guest's two hop paths stop, and reconnect. Compare the reported exit IP from the router's admin screen, the Mac monitor, and the guest probe individually. A stale handshake is not proof of a fresh usable path.
- If the inner peer never handshakes, verify the outer peer, check the inner endpoint family and port, and check that the outer peer's exit allows that traffic. If handshakes work but large requests stall, check MTU on each tunnel. A blocked host VPN endpoint needs a precisely scoped `allow endpoint` entry. Keep the router and the Mac's rollback paths open while testing.

## Offline Mac recovery

In the standard macOS Terminal, run this if the app UI has closed or the watchdog is unresponsive. The legacy directory name remains for upgrades and offline rollback.

```sh
sudo /bin/sh /Library/PrivilegedHelperTools/PrivacyDesk/recover.sh rollback
```

For removal of the two jobs and their settings:

```sh
sudo /bin/sh /Library/PrivilegedHelperTools/PrivacyDesk/recover.sh uninstall
```

If a previous version is installed without the recovery script, run the bundled copy:

```sh
sudo /bin/sh "./Calculator.app/Contents/Resources/app/scripts/mac-recover.sh" rollback
```

The scripts remove this service's labeled rules and its PF enable reference. The uninstall edits only the recorded cletch anchor block in the on-disk config. It does not reload the global PF ruleset during removal. An active deny from another product requires that product's own recovery. Applications whose connections were interrupted may need to reconnect.

## Mac troubleshooting in the standard Terminal

```sh
# Inspect recent service errors
sudo tail -n 60 /Library/PrivilegedHelperTools/PrivacyDesk/helper.log
# See whether the service and recovery job were loaded
sudo launchctl print system/local.privacydesk.helper
sudo launchctl print system/local.privacydesk.recovery
# Inspect cletch's exact PF anchor without changing rules
sudo /sbin/pfctl -a privacy-desk -s rules
# Compare the OS route and active interfaces
/sbin/route -n get -inet 1.1.1.1
/sbin/route -n get -inet6 2606:4700:4700::1111
/sbin/ifconfig -l
```

- **“Bad CPU type” or Intel launch failure.** Run `uname -m` and `file` as above. Use the x64 archive on Intel. The developer build requires a native x64 runtime on Intel. The minimum OS for the packaged Electron version is Monterey. [Electron compatibility](https://www.electronjs.org/docs/latest/breaking-changes)
- **System service does not install.** Confirm Xcode tools and Python, finish the OS authorization, and check the service log. You can install from a trusted extracted bundle in Terminal using `sudo /bin/sh "./Calculator.app/Contents/Resources/app/scripts/mac-service.sh" install`.
- **Rules error / custom PF rules.** First activation checks the live PF rules and adds the cletch entry point if safe. Start with cletch off and inspect the preceding commands. An unrelated PF filter, Internet Sharing, or a changed anchor can block activation. Use a separate test machine or your firewall's documented integration. [Apple PF limitations](https://developer.apple.com/documentation/technotes/tn3165-packet-filter-is-not-api)
- **Internet stopped after a trial.** Run the offline rollback and restart the VPN client. Check `route -n get default` and `scutil --dns` if the VPN did not restore DHCP or DNS after reconnect. Do not globally flush PF or reset unrelated network settings.
- **No public IP or counters.** Run `ip watch on` and inspect `ip now`. The lookup respects the active filter, can fail on an unavailable address family and is subject to the provider's limits. OS permission or diagnostic command changes can hide counters or TCP peers. Route and service state are shown independently.
- **SSH “host key verification failed”.** Compare the server fingerprint in ordinary SSH. Remove or update a stale known-host entry only after independently validating the new key. **“Permission denied”** usually means the key is unauthorized, the agent isn't available, or the guest's sudoers rule is missing. **“Address already in use”** means choose a different local port.
- **Guest “operation not permitted” or “unknown device type”.** Install the helper inside a Linux VM with a WireGuard-enabled kernel and network namespaces. The helper needs guest root privileges, so host macOS and restricted containers are unsuitable. Use the guest console for recovery.

## Windows build and recovery

Use Visual Studio Native Tools with MSVC and the Windows SDK, 64-bit Python 3.9+ installed under Program Files for all users, Node.js, and Windows OpenSSH Client for tunnels.

```cmd
scripts\build-wfp.cmd
npm install
npm run package
```

Distribute the whole `dist\Calculator` folder and start `Calculator.exe`. In the app use `service install` and approve UAC. The Windows backend uses WFP and the scheduler supports independent rollback. Test this backend on a separate local Windows machine before use.

In standard **elevated PowerShell**:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:ProgramFiles\Privacy Desk\recover.ps1" -Action rollback
```

Use `-Action uninstall` to remove the installed helper and both tasks. For repair before installation from a packaged folder, use its `resources\app\scripts\windows-service.ps1` script instead.

## Build from source on an Intel Mac

In the project folder, use a native Intel installation of Node.js. Keep the project outside the system Applications folder.

```sh
node -p 'process.arch'                 # x64 expected
npm install
npm test
npm run package
open "./dist/Calculator.app"
```

An installed standalone Electron binary also works by setting `PRIVACY_DESK_ELECTRON` to its absolute executable path before `npm run package`. Set `CLETCH_OUTPUT_DIR` to build into a different folder. The packager copies the Calculator icon locally on the build Mac and keeps the original Apple application in place. The English inner UI uses native monospace and locally bundled Exo under the SIL Open Font License.

`npm test` verifies the calculator gate, filter state and rollback, parsers, console data and SSH argument safety. The live Mac PF and Windows WFP filters and the router-to-guest chain depend on OS and network configuration and need real VM/device tests before relying on them.

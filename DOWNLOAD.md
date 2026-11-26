# Download only, then read START.txt

Paste this block into ordinary macOS Terminal. It downloads a small helper,
then runs it to fetch the matching Intel or Apple silicon package. The helper
verifies the pinned ZIP SHA-256, unpacks it in Downloads, and creates START.txt
beside Calculator.app. It prints the folder path and the command to read START.txt.

If the normal DNS lookup fails, curl retries with Cloudflare DNS-over-HTTPS for
this download. Cloudflare receives the DNS lookup. System DNS is unchanged.

~~~sh
(
  set -eu
  mkdir -p "$HOME/Downloads"
  cletch_script="$(mktemp "$HOME/Downloads/cletch-download.XXXXXX")"
  cletch_source="https://raw.githubusercontent.com/elsasambas/cletch/main/scripts/download-macos.sh"
  curl -fL --connect-timeout 12 --max-time 45 "$cletch_source" -o "$cletch_script" ||
    curl -fL --doh-url https://1.1.1.1/dns-query --connect-timeout 15 --max-time 45 "$cletch_source" -o "$cletch_script"
  /bin/sh "$cletch_script"
)
~~~

Read START.txt to launch the application and configure its optional service.
Requires macOS 12 or later.

## Why curl could not download

The message “curl: (6) Could not resolve host: github.com” means the DNS resolver
did not return an IP address for GitHub. It occurs before HTTP. A missing release
or bad download path cannot cause that specific message.

VPN DNS, a stale resolver, router settings or the current network can cause it.
The screenshot alone does not identify which one. These commands read the current
state:

~~~sh
dscacheutil -q host -a name github.com
scutil --dns
curl -I --connect-timeout 10 --max-time 20 https://github.com
~~~

Try a connected VPN or a phone hotspot if ordinary DNS and DoH both fail.
Use the offline recovery commands in START.txt if cletch filtering was enabled
previously. A DNS workaround cannot fix an unavailable route or a VPN client
blocking the connection.

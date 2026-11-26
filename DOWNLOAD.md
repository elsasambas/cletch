# Download only, then read START.txt

Paste this block into ordinary macOS Terminal while connected to the internet.
It fetches the matching Intel or Apple silicon package, verifies its pinned
SHA-256, unpacks it in Downloads, and creates START.txt beside Calculator.app.

~~~sh
(
  set -eu
  mkdir -p "$HOME/Downloads"
  cletch_script="$(mktemp "$HOME/Downloads/cletch-download.XXXXXX")"
  curl -fL --retry 2 --connect-timeout 15 --max-time 60 \
    https://raw.githubusercontent.com/elsasambas/cletch/main/scripts/download-macos.sh \
    -o "$cletch_script"
  /bin/sh "$cletch_script"
)
~~~

The helper prints the folder path and the command to open START.txt.
Read START.txt to launch the application and configure its optional service.
Requires macOS 12 or later.

## Download troubleshooting

If curl reports “Could not resolve host”, check that the laptop has internet.
When your network relies on a VPN, connect that VPN before retrying.
The error occurs before HTTP and does not by itself mean that the archive is
missing. You can inspect DNS using these read-only commands:

~~~sh
dscacheutil -q host -a name github.com
scutil --dns
curl -I --connect-timeout 10 --max-time 20 https://github.com
~~~

If your current network still cannot reach GitHub, test a phone hotspot.
See START.txt for the separate offline recovery procedure if cletch filtering
was previously enabled.

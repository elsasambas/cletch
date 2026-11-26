#!/bin/sh
# Download and unpack only.
set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
cletch_arch="$(uname -m)"
case "$cletch_arch" in
  arm64) cletch_sha=774dfc96cedb2f3492dfc783f2423e9eda27a876f47b9116fee5d9eca2b5d9de;;
  x86_64) cletch_sha=2102c6a35590052f065286c1d58cc504385577576af80d844be3720a0b218a28;;
  *) echo "Unsupported architecture: $cletch_arch" >&2; exit 1;;
esac
mkdir -p "$HOME/Downloads"
cletch_dir="$(mktemp -d "$HOME/Downloads/cletch.XXXXXX")"
cd "$cletch_dir"
cletch_archive="cletch-download-$cletch_arch.zip"
cletch_url="https://github.com/elsasambas/cletch/releases/download/v2.08upt.full/$cletch_archive"
echo "Downloading cletch for $cletch_arch to $cletch_dir"
if /usr/bin/curl -fL --connect-timeout 12 --max-time 600 --speed-time 40 --speed-limit 100 "$cletch_url" -o "$cletch_archive.part"; then
  :
else
  cletch_error=$?
  case "$cletch_error" in
    6|28)
      echo "DNS or connection failed. Retrying with encrypted Cloudflare DNS for this request."
      if ! /usr/bin/curl -fL --doh-url https://1.1.1.1/dns-query --connect-timeout 15 --max-time 600 --speed-time 40 --speed-limit 100 "$cletch_url" -o "$cletch_archive.part"; then
        echo "Download failed. Check VPN connectivity or try another network/hotspot." >&2
        echo "No app was installed. Download folder: $cletch_dir" >&2
        exit 1
      fi;;
    *) echo "Download failed (curl $cletch_error). Folder: $cletch_dir" >&2; exit 1;;
  esac
fi
mv "$cletch_archive.part" "$cletch_archive"
printf '%s  %s\n' "$cletch_sha" "$cletch_archive" > CHECKSUM.txt
/usr/bin/shasum -a 256 -c CHECKSUM.txt
/usr/bin/ditto -x -k "$cletch_archive" .
cd "cletch-$cletch_arch"
/bin/cp START-HERE.md START.txt
cat >> START.txt <<'TXT'

DOWNLOAD TROUBLESHOOTING — macOS Terminal

curl: (6) Could not resolve host: github.com
This is a DNS lookup failure before GitHub serves the file. It does not mean the
release is missing. Check whether your VPN is connected and try another network
or a phone hotspot. The downloader can retry with encrypted Cloudflare DNS for
that request. The OS DNS configuration is unchanged.

Read-only diagnostics in ordinary macOS Terminal:
  dscacheutil -q host -a name github.com
  scutil --dns
  curl -I --connect-timeout 10 --max-time 20 https://github.com

Compare with encrypted DNS:
  curl -I --connect-timeout 15 --max-time 25 --doh-url https://1.1.1.1/dns-query https://github.com

If both requests fail, check the VPN client, its kill switch, and the network.
TXT
echo
echo "Download verified and unpacked."
echo "Package folder: $cletch_dir/cletch-$cletch_arch"
echo "Read START.txt for launch commands:"
printf 'open -a TextEdit "%s/START.txt"\n' "$cletch_dir/cletch-$cletch_arch"

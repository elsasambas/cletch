# Download and launch on macOS

Paste this whole block into the ordinary macOS Terminal. It detects Apple silicon or Intel, downloads the matching complete package, verifies SHA-256, extracts it, and opens the English quick-start instructions.

```sh
(
  set -eu
  cletch_arch="$(uname -m)"
  case "$cletch_arch" in arm64|x86_64) ;; *) echo "Unsupported Mac architecture"; exit 1;; esac
  cletch_dir="$(mktemp -d "$HOME/Downloads/cletch.XXXXXX")"
  cd "$cletch_dir"
  cletch_url="https://github.com/elsasambas/cletch/releases/download/v2.08upt.full"
  curl --fail --location --retry 2 "$cletch_url/cletch-download-$cletch_arch.zip" -o "cletch-download-$cletch_arch.zip"
  curl --fail --location --retry 2 "$cletch_url/SHA256SUMS.txt" -o SHA256SUMS.txt
  grep "  cletch-download-$cletch_arch.zip$" SHA256SUMS.txt > CHECKSUM.txt
  shasum -a 256 -c CHECKSUM.txt
  ditto -x -k "cletch-download-$cletch_arch.zip" .
  cd "cletch-$cletch_arch"
  codesign --verify --deep --strict "./Calculator.app"
  open ./START-HERE.md
  open "./Calculator.app"
)
```

The extracted package stays in the newly created cletch folder in Downloads.
The app leaves the filter off on launch. See START-HERE.md before service setup.
The app needs macOS 12 or newer and is locally ad-hoc signed, without Apple notarization.

In Calculator enter 198+304=, then +600/4=. In the local sign-in prompt type cletch.
Use help inside cletch. Use the offline recovery command in START-HERE.md if needed.

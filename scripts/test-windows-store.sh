#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
win_hanzod="$script_dir/windows-hanzod.sh"
win_msix="$script_dir/windows-msix.sh"
test_dir=$(mktemp -d)
trap 'rm -rf "$test_dir"' EXIT

assert_failure() {
  local script=$1 expected=$2 output
  shift 2
  if output=$(bash "$script" "$@" 2>&1); then
    printf 'Expected failure from %s %s\n' "$script" "$*" >&2
    exit 1
  fi
  if [[ "$output" != *"$expected"* ]]; then
    printf 'Expected %q, got %q\n' "$expected" "$output" >&2
    exit 1
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# 1. Exercise windows-hanzod.sh offline with a synthetic PE executable (MZ header).
export HANZOD_WIN_TEST_ASSETS="$test_dir/assets"
mkdir -p "$HANZOD_WIN_TEST_ASSETS" "$test_dir/bin" "$test_dir/pe"
printf 'MZ\x90\x00\x03\x00\x00\x00test-hanzod-pe-binary' > "$test_dir/pe/hanzod.exe"
archive="$HANZOD_WIN_TEST_ASSETS/hanzod-windows-amd64.tar.gz"
tar -czf "$archive" -C "$test_dir/pe" hanzod.exe
printf '%s  hanzod-windows-amd64.tar.gz\n' "$(sha256_of "$archive")" > "$archive.sha256"

cat > "$test_dir/bin/curl" <<'CURL'
#!/usr/bin/env bash
set -euo pipefail
[[ "$#" -eq 6 && "$4" == -o ]]
case "$6" in
  https://github.com/hanzoai/node/releases/download/v*/hanzod-windows-*)
    cp "$HANZOD_WIN_TEST_ASSETS/${6##*/}" "$5"
    ;;
  *) exit 1 ;;
esac
CURL
chmod +x "$test_dir/bin/curl"
export PATH="$test_dir/bin:$PATH"

src="$test_dir/src-tauri"
mkdir -p "$src"
printf '{"bundle":{"windows":{"nsis":{"installerIcon":"icons/icon.ico"}}}}\n' > "$src/tauri.windows.conf.json"
bash "$win_hanzod" stage x86_64-pc-windows-msvc "$src"
jq -e '.bundle.externalBin == ["binaries/hanzod"] and .bundle.windows.nsis.installerIcon == "icons/icon.ico"' \
  "$src/tauri.windows.conf.json" >/dev/null
[[ -f "$src/binaries/hanzod-x86_64-pc-windows-msvc.exe" ]]

bundle_dir="$test_dir/bundle"
mkdir -p "$bundle_dir"
assert_failure "$win_hanzod" 'missing executable' verify x86_64-pc-windows-msvc "$bundle_dir"
cp "$src/binaries/hanzod-x86_64-pc-windows-msvc.exe" "$bundle_dir/hanzod.exe"
bash "$win_hanzod" verify x86_64-pc-windows-msvc "$bundle_dir"

# Tampered archive fails SHA256 verification.
printf 'not-a-pe-file' > "$test_dir/pe/hanzod.exe"
tar -czf "$archive" -C "$test_dir/pe" hanzod.exe
bad_src="$test_dir/bad-src"
mkdir -p "$bad_src"
assert_failure "$win_hanzod" 'SHA256 mismatch' stage x86_64-pc-windows-msvc "$bad_src"

# Non-PE binary fails MZ header verification even with matching checksum.
printf '%s  hanzod-windows-amd64.tar.gz\n' "$(sha256_of "$archive")" > "$archive.sha256"
assert_failure "$win_hanzod" 'not a Windows PE executable' stage x86_64-pc-windows-msvc "$bad_src"

# 2. Exercise windows-msix.sh prepare + XML validation + WinGet manifest generation.
icons="$test_dir/icons"
mkdir -p "$icons"
for tile in StoreLogo.png Square44x44Logo.png Square71x71Logo.png Square150x150Logo.png Square310x310Logo.png; do
  printf '\x89PNG\r\n\x1a\n' > "$icons/$tile"
done
printf 'MZ\x90\x00test-desktop-exe' > "$test_dir/hanzo-desktop.exe"

staging="$test_dir/msix-staging"
MSSTORE_IDENTITY_NAME="HanzoAI.HanzoDesktop" \
MSSTORE_PUBLISHER="CN=12345678-ABCD-EF01-2345-6789ABCDEF01" \
  bash "$win_msix" prepare v1.1.100-beta.1 "$test_dir/hanzo-desktop.exe" "$bundle_dir/hanzod.exe" "$icons" "$staging" x64

[[ -f "$staging/hanzo-desktop.exe" && -f "$staging/hanzod.exe" && -f "$staging/AppxManifest.xml" ]]
python3 - "$staging/AppxManifest.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
tree = ET.parse(sys.argv[1])
root = tree.getroot()
ns = {
    "f": "http://schemas.microsoft.com/appx/manifest/foundation/windows10",
    "rescap": "http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities",
}
ident = root.find("f:Identity", ns)
assert ident is not None
assert ident.attrib["Name"] == "HanzoAI.HanzoDesktop"
assert ident.attrib["Publisher"] == "CN=12345678-ABCD-EF01-2345-6789ABCDEF01"
assert ident.attrib["Version"] == "1.1.100.0"
assert ident.attrib["ProcessorArchitecture"] == "x64"
caps = [c.attrib["Name"] for c in root.findall("f:Capabilities/rescap:Capability", ns)]
assert "runFullTrust" in caps
PY

winget_dir="$test_dir/winget"
sha=$(sha256_of "$test_dir/hanzo-desktop.exe")
bash "$win_msix" winget 1.1.100 "https://github.com/hanzoai/desktop/releases/download/v1.1.100/Hanzo_Desktop_1.1.100_x64-setup.exe" "$sha" "$winget_dir"
grep -q 'PackageIdentifier: Hanzo.Desktop' "$winget_dir/Hanzo.Desktop.yaml"
grep -q 'Silent: /S' "$winget_dir/Hanzo.Desktop.installer.yaml"
grep -q "InstallerSha256: ${sha^^}" "$winget_dir/Hanzo.Desktop.installer.yaml"
grep -q 'Publisher: Hanzo AI, Inc.' "$winget_dir/Hanzo.Desktop.locale.en-US.yaml"

printf 'Windows Store MSIX + hanzod + WinGet packaging tests passed\n'

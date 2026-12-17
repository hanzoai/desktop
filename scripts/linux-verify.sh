#!/usr/bin/env bash
set -euo pipefail

# Post-build verification gate for Hanzo Desktop Linux bundles (.deb + .AppImage).
# Prevents shipping binaries linked against bleeding-edge GLIBC (e.g. GLIBC_2.43
# from Ubuntu 26.04) or broken .desktop/control metadata.
#
# Usage:
#   linux-verify.sh <deb-file> <appimage-file>
#   linux-verify.sh --check-glibc <max-ver> <elf-file>
#   linux-verify.sh --ensure-desktop-exec <desktop-template>

MAX_GLIBC="${MAX_GLIBC:-2.35}"

fail() {
  printf 'linux-verify: FAIL: %s\n' "$*" >&2
  exit 1
}

check_glibc_ceiling() {
  local max_ver=$1 bin=$2
  [[ -f "$bin" ]] || fail "missing ELF binary: $bin"
  local versions
  versions=$(readelf -V "$bin" 2>/dev/null | grep -oE 'GLIBC_[0-9]+\.[0-9]+' | sed 's/GLIBC_//' | sort -Vu || true)
  if [[ -z "$versions" ]]; then
    echo "linux-verify: $bin has no dynamic GLIBC version requirements (static) — OK"
    return 0
  fi
  local highest
  highest=$(printf '%s\n' "$versions" | tail -n 1)
  python3 - "$highest" "$max_ver" "$bin" <<'PY'
import sys
got = tuple(int(x) for x in sys.argv[1].split('.'))
lim = tuple(int(x) for x in sys.argv[2].split('.'))
if got > lim:
    print(f"linux-verify: FAIL: {sys.argv[3]} requires GLIBC_{sys.argv[1]} > allowed GLIBC_{sys.argv[2]}", file=sys.stderr)
    sys.exit(1)
print(f"linux-verify: {sys.argv[3]} max GLIBC_{sys.argv[1]} <= GLIBC_{sys.argv[2]} — OK")
PY
}

ensure_desktop_exec() {
  local tpl=$1
  [[ -f "$tpl" ]] || fail "missing desktop template: $tpl"
  python3 - "$tpl" <<'PY'
import re, sys
from pathlib import Path

p = Path(sys.argv[1])
text = p.read_text(encoding="utf-8")
fixed = re.sub(
    r'^Exec=\{\{exec\}\}(?:\{\{exec_arg\}\})?[ \t]*$',
    'Exec={{exec}}{{#if exec_arg}}{{exec_arg}}{{else}} %U{{/if}}',
    text,
    flags=re.M,
)
if fixed != text:
    p.write_text(fixed, encoding="utf-8")
    print(f"linux-verify: patched {p} to emit %U when tauri-bundler omits exec_arg")
else:
    print(f"linux-verify: {p} already preserves Exec field code")
PY
}

if [[ "${1:-}" == "--check-glibc" ]]; then
  [[ "$#" -eq 3 ]] || fail "usage: linux-verify.sh --check-glibc <max-ver> <elf-file>"
  check_glibc_ceiling "$2" "$3"
  exit 0
fi

if [[ "${1:-}" == "--ensure-desktop-exec" ]]; then
  [[ "$#" -eq 2 ]] || fail "usage: linux-verify.sh --ensure-desktop-exec <desktop-template>"
  ensure_desktop_exec "$2"
  exit 0
fi

[[ "$#" -eq 2 ]] || fail "usage: linux-verify.sh <deb-file> <appimage-file>"
deb_file=$1
appimage_file=$2

[[ -f "$deb_file" ]] || fail "missing deb: $deb_file"
[[ -f "$appimage_file" ]] || fail "missing AppImage: $appimage_file"

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

# 1. Inspect .deb control metadata & maintainer scripts
dpkg-deb -e "$deb_file" "$scratch/ctrl"
control="$scratch/ctrl/control"
[[ -f "$control" ]] || fail ".deb missing control file"
grep -q 'libwebkit2gtk-4.1-0' "$control" || fail ".deb control missing libwebkit2gtk-4.1-0"
grep -q 'libssl3t64 | libssl3' "$control" || fail ".deb control missing libssl3t64 | libssl3"
grep -q 'xdg-utils' "$control" || fail ".deb control missing xdg-utils"
[[ -f "$scratch/ctrl/postinst" ]] || fail ".deb missing postinst maintainer script"
[[ -f "$scratch/ctrl/postrm" ]] || fail ".deb missing postrm maintainer script"
! grep -q '(none)' "$control" || fail ".deb control contains '(none)' placeholder description"

# 2. Extract .deb payload & verify binary ABI + .desktop entry + hanzod sidecar
dpkg-deb -x "$deb_file" "$scratch/deb"
check_glibc_ceiling "$MAX_GLIBC" "$scratch/deb/usr/bin/hanzo-desktop"
if [[ -f "$scratch/deb/usr/bin/hanzod" ]]; then
  check_glibc_ceiling "$MAX_GLIBC" "$scratch/deb/usr/bin/hanzod"
else
  fail ".deb missing bundled usr/bin/hanzod sidecar"
fi

desktop_file=$(find "$scratch/deb/usr/share/applications" -name '*.desktop' | head -n 1)
[[ -n "$desktop_file" && -f "$desktop_file" ]] || fail ".deb missing .desktop file"
grep -qE '^Categories=.+' "$desktop_file" || fail ".desktop Categories= is empty"
grep -qE '^Exec=.*hanzo-desktop.*%[uU]' "$desktop_file" || fail ".desktop Exec= missing %u/%U for hanzo:// deep links"
grep -q 'x-scheme-handler/hanzo' "$desktop_file" || fail ".desktop missing x-scheme-handler/hanzo MimeType"

# 3. Extract .AppImage & verify binary ABI
chmod +x "$appimage_file"
(cd "$scratch" && APPIMAGE_EXTRACT_AND_RUN=1 "$appimage_file" --appimage-extract >/dev/null)
check_glibc_ceiling "$MAX_GLIBC" "$scratch/squashfs-root/usr/bin/hanzo-desktop"
if [[ -f "$scratch/squashfs-root/usr/bin/hanzod" ]]; then
  check_glibc_ceiling "$MAX_GLIBC" "$scratch/squashfs-root/usr/bin/hanzod"
else
  fail ".AppImage missing bundled usr/bin/hanzod sidecar"
fi

echo "linux-verify: all Linux bundle checks passed (.deb + .AppImage, GLIBC <= $MAX_GLIBC)"

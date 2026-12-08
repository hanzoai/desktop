#!/usr/bin/env bash
set -euo pipefail

# Stage and verify the Windows `hanzod.exe` sidecar next to `hanzo-desktop.exe`
# before Tauri builds the NSIS installer, portable archive, and MSIX Store package.
# Single version pin lives in hanzo-inc/app desktop/scripts/release/hanzod-version.
resolve_node_release() {
  local dir=$1 pin
  if [[ -n "${HANZOD_VERSION:-}" ]]; then
    printf '%s' "$HANZOD_VERSION"
    return
  fi
  pin="$dir/../scripts/release/hanzod-version"
  if [[ -f "$pin" ]]; then
    tr -d '[:space:]' < "$pin"
    return
  fi
  printf 'v1.19.6'
}

fail() {
  printf 'hanzod-win: %s\n' "$*" >&2
  exit 1
}

verify_pe_binary() {
  local binary=$1 magic
  [[ -f "$binary" && -s "$binary" ]] || fail "missing executable $binary"
  magic=$(LC_ALL=C head -c 2 "$binary" | od -An -tx1 | tr -d ' \n')
  [[ "$magic" == "4d5a" ]] || fail "$binary is not a Windows PE executable (expected MZ header)"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

download_binary() {
  local asset_arch=$1 target=$2
  local archive="hanzod-windows-$asset_arch.tar.gz" expected actual binary
  binary="$scratch/hanzod-$target.exe"

  curl -fsSL --retry 3 -o "$scratch/$archive" "$download_url/$archive"
  curl -fsSL --retry 3 -o "$scratch/$archive.sha256" "$download_url/$archive.sha256"
  read -r expected _ < "$scratch/$archive.sha256"
  actual=$(sha256_of "$scratch/$archive")
  [[ "$actual" == "$expected" ]] || fail "SHA256 mismatch for $archive (expected $expected, got $actual)"

  tar -xOzf "$scratch/$archive" hanzod.exe > "$binary"
  chmod 755 "$binary"
  verify_pe_binary "$binary"
}

[[ "$#" -eq 3 ]] || fail 'usage: windows-hanzod.sh <stage|verify> <rust-target> <src-tauri-dir|bundle-dir>'
action=$1 target=$2 directory=$3
node_release=$(resolve_node_release "$directory")
download_url="https://github.com/hanzoai/node/releases/download/$node_release"

case "$target" in
  x86_64-pc-windows-msvc|x86_64-pc-windows-gnu) asset_arch=amd64 ;;
  aarch64-pc-windows-msvc) asset_arch=arm64 ;;
  *) fail "unsupported Windows target $target" ;;
esac

case "$action" in
  stage)
    scratch=$(mktemp -d)
    trap 'rm -rf "$scratch"' EXIT

    download_binary "$asset_arch" "$target"

    config="$directory/tauri.windows.conf.json"
    if [[ ! -f "$config" ]]; then
      printf '{}\n' > "$config"
    fi
    jq '.bundle.externalBin |= ((. // []) | if index("binaries/hanzod") then . else . + ["binaries/hanzod"] end)' \
      "$config" > "$scratch/tauri.windows.conf.json"
    mkdir -p "$directory/binaries"
    install -m 755 "$scratch/hanzod-$target.exe" "$directory/binaries/hanzod-$target.exe"
    cat "$scratch/tauri.windows.conf.json" > "$config"
    ;;
  verify)
    verify_pe_binary "$directory/hanzod.exe"
    ;;
  *) fail "unsupported action $action" ;;
esac

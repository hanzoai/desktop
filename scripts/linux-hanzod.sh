#!/usr/bin/env bash
set -euo pipefail

# Stage and verify the Linux `hanzod` sidecar next to `hanzo-desktop` before
# Tauri builds the .deb, .rpm, and .AppImage bundles.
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
  printf 'v0.6.3'
}

fail() {
  printf 'hanzod-linux: %s\n' "$*" >&2
  exit 1
}

verify_elf_binary() {
  local binary=$1 magic
  [[ -f "$binary" && -s "$binary" ]] || fail "missing executable $binary"
  magic=$(LC_ALL=C head -c 4 "$binary" | od -An -tx1 | tr -d ' \n')
  [[ "$magic" == "7f454c46" ]] || fail "$binary is not an ELF executable (got $magic)"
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
  local archive="hanzod-linux-$asset_arch.tar.gz" expected actual binary
  binary="$scratch/hanzod-$target"

  curl -fsSL --retry 3 -o "$scratch/$archive" "$download_url/$archive"
  curl -fsSL --retry 3 -o "$scratch/$archive.sha256" "$download_url/$archive.sha256"
  read -r expected _ < "$scratch/$archive.sha256"
  actual=$(sha256_of "$scratch/$archive")
  [[ "$actual" == "$expected" ]] || fail "SHA256 mismatch for $archive (expected $expected, got $actual)"

  tar -xOzf "$scratch/$archive" hanzod > "$binary"
  chmod 755 "$binary"
  verify_elf_binary "$binary"
}

[[ "$#" -eq 3 ]] || fail 'usage: linux-hanzod.sh <stage|verify> <rust-target> <src-tauri-dir|bin-dir>'
action=$1 target=$2 directory=$3
node_release=$(resolve_node_release "$directory")
download_url="https://github.com/hanzoai/node/releases/download/$node_release"

case "$target" in
  x86_64-unknown-linux-gnu) asset_arch=amd64 ;;
  aarch64-unknown-linux-gnu) asset_arch=arm64 ;;
  *) fail "unsupported Linux target $target" ;;
esac

case "$action" in
  stage)
    scratch=$(mktemp -d)
    trap 'rm -rf "$scratch"' EXIT

    download_binary "$asset_arch" "$target"

    config="$directory/tauri.linux.conf.json"
    if [[ ! -f "$config" ]]; then
      printf '{}\n' > "$config"
    fi
    jq '.bundle.externalBin |= ((. // []) | if index("binaries/hanzod") then . else . + ["binaries/hanzod"] end)' \
      "$config" > "$scratch/tauri.linux.conf.json"
    mkdir -p "$directory/binaries"
    install -m 755 "$scratch/hanzod-$target" "$directory/binaries/hanzod-$target"
    cat "$scratch/tauri.linux.conf.json" > "$config"
    echo "staged Linux hanzod ($node_release, $target)"
    ;;
  verify)
    verify_elf_binary "$directory/hanzod"
    ;;
  *) fail "unsupported action $action" ;;
esac

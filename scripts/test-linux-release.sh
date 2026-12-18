#!/usr/bin/env bash
set -euo pipefail

# Contract & unit tests for Linux release workflow and helper scripts.
repo_root=$(cd "$(dirname "$0")/.." && pwd)
release_yml="$repo_root/.github/workflows/release.yml"
ci_yml="$repo_root/.github/workflows/ci.yml"
forge_cicd="$repo_root/.hanzo/workflows/cicd.yml"

fail() {
  printf 'test-linux-release: FAIL: %s\n' "$*" >&2
  exit 1
}

# 1. Validate shell syntax of Linux release helper scripts
bash -n "$repo_root/scripts/linux-hanzod.sh"
bash -n "$repo_root/scripts/linux-verify.sh"

# 2. Verify release.yml Linux job pins ubuntu:22.04 build container (never ubuntu-latest / glibc 2.43)
python3 - "$release_yml" "$ci_yml" "$forge_cicd" <<'PY'
import re, sys
from pathlib import Path

rel = Path(sys.argv[1]).read_text(encoding="utf-8")
ci = Path(sys.argv[2]).read_text(encoding="utf-8")
forge = Path(sys.argv[3]).read_text(encoding="utf-8")

m = re.search(r'^  build-linux:\n(.*?)(?=^  \w[\w-]*:|\Z)', rel, re.M | re.S)
assert m, "missing build-linux job in release.yml"
linux_job = m.group(1)

assert "runner: ubuntu-latest" not in linux_job, "linux job must not use ubuntu-latest (causes GLIBC_2.43 ABI lock-in)"
assert "image: ubuntu:22.04" in linux_job, "linux job must build inside ubuntu:22.04 container for GLIBC <= 2.35"
assert "NO_STRIP: '1'" in linux_job, "linux job must set NO_STRIP: '1' for AppImage linuxdeploy"
assert "APPIMAGE_EXTRACT_AND_RUN: '1'" in linux_job, "linux job must set APPIMAGE_EXTRACT_AND_RUN: '1'"
assert "scripts/linux-hanzod.sh stage" in linux_job, "linux job must stage hanzod sidecar"
assert "scripts/linux-verify.sh --ensure-desktop-exec" in linux_job, \
    "linux job must ensure .desktop template preserves %U deep-link arg before tauri build"
assert "scripts/linux-verify.sh" in linux_job, "linux job must run post-build linux-verify.sh ABI gate"

dep_pos = linux_job.index("Install Linux build dependencies")
fetch_pos = linux_job.index("Fetch build tree")
patch_pos = linux_job.index("scripts/linux-verify.sh --ensure-desktop-exec")
build_pos = linux_job.index("pnpm exec tauri build")
assert dep_pos < fetch_pos < patch_pos < build_pos, \
    "linux job step ordering must be deps -> fetch -> ensure-desktop-exec -> tauri build"

ws = re.search(r'^  build-windows-store:\n(.*?)(?=^  \w[\w-]*:|\Z)', rel, re.M | re.S)
assert ws, "missing build-windows-store job in release.yml"
ws_job = ws.group(1)
assert "hanzoai/spa.git" in ws_job and "spa.exe" in ws_job and "GITHUB_PATH" in ws_job, \
    "build-windows-store job must build spa.exe and add its directory to GITHUB_PATH"
assert "cargo fetch" in ws_job and "SOURCE_FETCH_TOKEN" in ws_job and "kms.sh" not in ws_job, \
    "build-windows-store job must prefetch private Cargo git dependencies via read-only SOURCE_FETCH_TOKEN (zero KMS)"
assert "MSYS_NO_PATHCONV=1" in ws_job, \
    "build-windows-store job must set MSYS_NO_PATHCONV=1 when invoking makeappx via windows-msix.sh pack"

# Verify CI/CD workflows have valid permissions
assert "runs-on: ubuntu-latest" in ci, "ci.yml must run on ubuntu-latest"
assert "contents: write" in forge and "packages: write" in forge and "id-token: write" in forge, \
    ".hanzo/workflows/cicd.yml must grant contents:write, packages:write, id-token:write for hanzoai/ci build.yml"
print("workflow contract assertions passed")
PY

# 3. Verify linux-hanzod.sh ELF verification rejects non-ELF and accepts ELF magic
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"
printf 'not an elf' > "$tmp/bin/hanzod"
if bash "$repo_root/scripts/linux-hanzod.sh" verify x86_64-unknown-linux-gnu "$tmp/bin" 2>/dev/null; then
  fail "linux-hanzod.sh accepted non-ELF file"
fi
printf '\x7fELF\x02\x01\x01\x00' > "$tmp/bin/hanzod"
bash "$repo_root/scripts/linux-hanzod.sh" verify x86_64-unknown-linux-gnu "$tmp/bin"

# 4. Verify linux-verify.sh --ensure-desktop-exec patches Exec={{exec}}{{exec_arg}} and Exec={{exec}} idempotently
cat > "$tmp/hanzo.desktop.hbs" <<'EOF'
[Desktop Entry]
Exec={{exec}}{{exec_arg}}
MimeType={{mime_type}}
EOF
bash "$repo_root/scripts/linux-verify.sh" --ensure-desktop-exec "$tmp/hanzo.desktop.hbs"
grep -qxF 'Exec={{exec}}{{#if exec_arg}}{{exec_arg}}{{else}} %U{{/if}}' "$tmp/hanzo.desktop.hbs" \
  || fail "expected Exec line with exec_arg fallback to %U"

# Idempotent on already-patched template
before=$(cat "$tmp/hanzo.desktop.hbs")
bash "$repo_root/scripts/linux-verify.sh" --ensure-desktop-exec "$tmp/hanzo.desktop.hbs"
after=$(cat "$tmp/hanzo.desktop.hbs")
[[ "$before" == "$after" ]] || fail "--ensure-desktop-exec was not idempotent"

# Also handles bare Exec={{exec}}
printf '[Desktop Entry]\nExec={{exec}}\n' > "$tmp/bare.desktop.hbs"
bash "$repo_root/scripts/linux-verify.sh" --ensure-desktop-exec "$tmp/bare.desktop.hbs"
grep -qxF 'Exec={{exec}}{{#if exec_arg}}{{exec_arg}}{{else}} %U{{/if}}' "$tmp/bare.desktop.hbs" \
  || fail "expected bare Exec={{exec}} to be patched with %U fallback"

echo "Linux release & GLIBC compatibility contract tests passed"

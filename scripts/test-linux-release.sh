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

m = re.search(r'^  linux:\n(.*?)(?=^  \w[\w-]*:|\Z)', rel, re.M | re.S)
assert m, "missing linux job in release.yml"
linux_job = m.group(1)

assert "runner: ubuntu-latest" not in linux_job, "linux job must not use ubuntu-latest (causes GLIBC_2.43 ABI lock-in)"
assert "image: ubuntu:22.04" in linux_job, "linux job must build inside ubuntu:22.04 container for GLIBC <= 2.35"
assert "NO_STRIP: '1'" in linux_job, "linux job must set NO_STRIP: '1' for AppImage linuxdeploy"
assert "APPIMAGE_EXTRACT_AND_RUN: '1'" in linux_job, "linux job must set APPIMAGE_EXTRACT_AND_RUN: '1'"
assert "scripts/linux-hanzod.sh stage" in linux_job, "linux job must stage hanzod sidecar"
assert "scripts/linux-verify.sh" in linux_job, "linux job must run post-build linux-verify.sh ABI gate"

dep_pos = linux_job.index("Install Linux build dependencies")
fetch_pos = linux_job.index("Fetch build tree")
assert dep_pos < fetch_pos, "Install Linux build dependencies must run before Fetch build tree inside ubuntu:22.04 container"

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

echo "Linux release & GLIBC compatibility contract tests passed"

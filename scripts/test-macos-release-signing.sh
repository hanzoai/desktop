#!/usr/bin/env bash
# Contract tests for production macOS Developer ID signing & notarization.
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
workflow="$repo_root/.github/workflows/release.yml"
helper="$repo_root/scripts/macos-apple-signing.sh"

fail() {
  printf 'test-macos-release-signing: %s\n' "$*" >&2
  exit 1
}

# 1. Production release workflow must NEVER set ad-hoc APPLE_SIGNING_IDENTITY: '-'.
if grep -qE "APPLE_SIGNING_IDENTITY:[[:space:]]*['\"]?-['\"]?" "$workflow"; then
  fail "release.yml must not set ad-hoc APPLE_SIGNING_IDENTITY: '-'"
fi

# A sign job handles prebuilt artifacts only. Credentials stay inside the process.
grep -q "scripts/release-credentials.py sign" "$repo_root/.github/workflows/sign.yml" || fail "missing signer"
grep -q "verify-and-notarize" "$repo_root/scripts/release-credentials.py" || fail "missing notarization step"
if grep -Eq "pnpm|cargo |npm |GITHUB_ENV|source " "$helper"; then
  fail "forbidden build, credential export or sourced code"
fi
if env -i PATH="$PATH" APPLE_SIGNING_IDENTITY='-' bash "$helper" verify-and-notarize >/dev/null 2>&1; then
  fail "ad-hoc signing allowed"
fi
if env -i PATH="$PATH" bash "$helper" verify-and-notarize >/dev/null 2>&1; then
  fail "credentials must be mandatory"
fi

# 3. Helper must check Developer ID authority, hardened runtime, stapler, syspolicy_check, notarytool, and spctl.
for needle in \
  "Authority=Developer ID Application:" \
  "Signature=adhoc" \
  "codesign --verify --deep --strict" \
  "xcrun stapler validate" \
  "syspolicy_check distribution" \
  "xcrun notarytool submit" \
  "xcrun stapler staple" \
  "spctl --assess --type open"
do
  grep -qF "$needle" "$helper" || fail "helper missing required verification gate: $needle"
done

printf 'macOS production signing & notarization contract tests passed\n'

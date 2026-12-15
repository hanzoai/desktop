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

# 2. Workflow must invoke fail-closed credential loading and notarization verification.
grep -q "scripts/macos-apple-signing.sh load-creds" "$workflow" \
  || fail "release.yml must load Apple signing credentials via scripts/macos-apple-signing.sh"
grep -q "scripts/macos-apple-signing.sh verify-and-notarize" "$workflow" \
  || fail "release.yml must build, sign, notarize, and verify via scripts/macos-apple-signing.sh"

# 3. Helper script must reject ad-hoc identity and missing credentials (fail-closed).
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if env -i PATH="$PATH" APPLE_SIGNING_IDENTITY='-' bash "$helper" load-creds "$tmp/missing-kms.sh" >/dev/null 2>&1; then
  fail "helper must reject APPLE_SIGNING_IDENTITY='-'"
fi

if env -i PATH="$PATH" bash "$helper" load-creds "$tmp/missing-kms.sh" >/dev/null 2>&1; then
  fail "helper must fail closed when Apple credentials are missing"
fi

# 4. Helper must export all 5 credentials into GITHUB_ENV when present.
gh_env="$tmp/github.env"
: > "$gh_env"
env -i PATH="$PATH" \
  GITHUB_ENV="$gh_env" \
  APPLE_CERTIFICATE="cert-b64" \
  APPLE_CERTIFICATE_PASSWORD="pw" \
  APPLE_API_ISSUER="issuer-id" \
  APPLE_API_KEY="key-id" \
  APPLE_API_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----" \
  bash "$helper" load-creds "$tmp/missing-kms.sh" >/dev/null

for var in APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_API_ISSUER APPLE_API_KEY APPLE_API_PRIVATE_KEY; do
  grep -q "^${var}<<__HANZO_EOF__$" "$gh_env" || fail "missing $var in GITHUB_ENV export"
done

# 5. Helper must check Developer ID authority, hardened runtime, stapler, syspolicy_check, notarytool, and spctl.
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

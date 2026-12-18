#!/usr/bin/env bash
# Contract tests for isolated post-build macOS Developer ID signing & notarization.
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
workflow="$repo_root/.github/workflows/release.yml"
helper="$repo_root/scripts/macos-apple-signing.sh"

fail() {
  printf 'test-macos-release-signing: %s\n' "$*" >&2
  exit 1
}

bash -n "$helper"

# 1. Production release workflow must NEVER set ad-hoc APPLE_SIGNING_IDENTITY: '-'.
if grep -qE "APPLE_SIGNING_IDENTITY:[[:space:]]*['\"]?-['\"]?" "$workflow"; then
  fail "release.yml must not set ad-hoc APPLE_SIGNING_IDENTITY: '-'"
fi

# 2. Workflow must invoke macos-apple-signing.sh strictly in post-build sign-macos, NEVER in build-macos.
python3 - "$workflow" <<'PY'
import re, sys
from pathlib import Path

raw = Path(sys.argv[1]).read_text(encoding="utf-8")

def extract_job(name: str) -> str:
    m = re.search(rf'^  {re.escape(name)}:\n(.*?)(?=^  [a-zA-Z0-9_-]+:|\Z)', raw, re.M | re.S)
    assert m, f"missing job {name!r} in release.yml"
    return m.group(1)

build_macos = extract_job("build-macos")
assert "macos-apple-signing.sh" not in build_macos, "build-macos must not invoke macos-apple-signing.sh"
assert "APPLE_" not in build_macos, "build-macos must not reference APPLE_* credentials"
assert "KMS_" not in build_macos, "build-macos must not reference KMS_* credentials"

sign_macos = extract_job("sign-macos")
assert "scripts/macos-apple-signing.sh sign-and-notarize" in sign_macos, \
    "sign-macos must run post-build sign-and-notarize via scripts/macos-apple-signing.sh"
for forbidden_cmd in ("pnpm ", "npm ", "cargo ", "vite ", "tauri build"):
    assert forbidden_cmd not in sign_macos, f"sign-macos must not run build command {forbidden_cmd!r}"
PY

# 3. Helper script must NEVER export credentials into GITHUB_ENV and NEVER run build tools.
if grep -vE '^[[:space:]]*#' "$helper" | grep -q 'GITHUB_ENV'; then
  fail "macos-apple-signing.sh must never write Apple credentials to GITHUB_ENV"
fi
if grep -vE '^[[:space:]]*#' "$helper" | grep -qE '\b(pnpm|npm|cargo|vite|tauri build)\b'; then
  fail "macos-apple-signing.sh must never invoke build commands"
fi

# 4. Helper must reject ad-hoc identity, missing KMS creds, and ambient APPLE_* GitHub secrets fallback.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/Hanzo.app/Contents/MacOS"

if env -i PATH="$PATH" APPLE_SIGNING_IDENTITY='-' bash "$helper" sign-and-notarize "$tmp/Hanzo.app" "$tmp/out.dmg" >/dev/null 2>&1; then
  fail "helper must reject APPLE_SIGNING_IDENTITY='-'"
fi

if env -i PATH="$PATH" bash "$helper" sign-and-notarize "$tmp/Hanzo.app" "$tmp/out.dmg" >/dev/null 2>&1; then
  fail "helper must fail closed when scoped KMS credentials are missing"
fi

if env -i PATH="$PATH" \
  APPLE_CERTIFICATE="cert-b64" \
  APPLE_CERTIFICATE_PASSWORD="pw" \
  APPLE_API_ISSUER="issuer-id" \
  APPLE_API_KEY="key-id" \
  APPLE_API_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----" \
  KMS_SIGN_CLIENT_ID="cid" \
  KMS_SIGN_CLIENT_SECRET="csec" \
  KMS_NOTARY_CLIENT_ID="ncid" \
  KMS_NOTARY_CLIENT_SECRET="ncsec" \
  bash "$helper" sign-and-notarize "$tmp/Hanzo.app" "$tmp/out.dmg" >/dev/null 2>&1; then
  fail "helper must reject ambient APPLE_* env vars (no GitHub secrets fallback)"
fi

if env -i PATH="$PATH" \
  KMS_CLIENT_SECRET="broad-secret" \
  KMS_SIGN_CLIENT_ID="cid" \
  KMS_SIGN_CLIENT_SECRET="csec" \
  KMS_NOTARY_CLIENT_ID="ncid" \
  KMS_NOTARY_CLIENT_SECRET="ncsec" \
  bash "$helper" sign-and-notarize "$tmp/Hanzo.app" "$tmp/out.dmg" >/dev/null 2>&1; then
  fail "helper must reject broad KMS_CLIENT_SECRET"
fi

# 5. Helper must check Developer ID authority, hardened runtime, ephemeral keychain cleanup in trap EXIT,
#    stapler, syspolicy_check, notarytool, and spctl.
for needle in \
  "trap cleanup EXIT" \
  "security delete-keychain" \
  "Authority=Developer ID Application:" \
  "Signature=adhoc" \
  "codesign --verify --deep --strict" \
  "xcrun stapler validate" \
  "syspolicy_check distribution" \
  "xcrun notarytool submit" \
  "xcrun stapler staple" \
  "spctl --assess --type open"
do
  grep -qF "$needle" "$helper" || fail "helper missing required verification/isolation gate: $needle"
done

printf 'macOS production signing & notarization contract tests passed\n'

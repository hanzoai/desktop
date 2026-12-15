#!/usr/bin/env bash
# Load Apple Developer ID & App Store Connect notarization credentials from
# Hanzo KMS (/desktop) or pre-populated GitHub Actions secrets, failing closed
# if any required credential is missing.
#
#   macos-apple-signing.sh load-creds <kms-script>
#   macos-apple-signing.sh verify-and-notarize <tauri-target> <app-src-dir>
set -euo pipefail

fail() {
  printf 'macos-apple-signing: %s\n' "$*" >&2
  exit 1
}

load_secret_or_kms() {
  local kms_script=$1 name=$2 val=""
  val="${!name:-}"
  if [[ -z "$val" && -n "${KMS_CLIENT_ID:-}" && -n "${KMS_CLIENT_SECRET:-}" && -f "$kms_script" ]]; then
    # shellcheck disable=SC1090
    source "$kms_script"
    val=$(kms_read desktop "$name") || val=""
  fi
  if [[ -z "$val" ]]; then
    fail "missing required Apple production signing credential: $name (configure in KMS /desktop/$name or GitHub Actions secrets; ad-hoc '-' signing is forbidden for releases)"
  fi
  if [[ -n "${GITHUB_ENV:-}" ]]; then
    printf '::add-mask::%s\n' "$val"
    {
      printf '%s<<__HANZO_EOF__\n' "$name"
      printf '%s\n' "$val"
      printf '__HANZO_EOF__\n'
    } >> "$GITHUB_ENV"
  fi
}

verify_app_signature() {
  local app=$1 info
  info=$(codesign -dv --verbose=2 "$app" 2>&1) || fail "codesign inspection failed for $app"
  if printf '%s\n' "$info" | grep -qiE 'Signature=adhoc|flags=.*adhoc'; then
    fail "$app is ad-hoc signed; production releases require Developer ID Application signing"
  fi
  if ! printf '%s\n' "$info" | grep -q 'Authority=Developer ID Application:'; then
    fail "$app is missing Developer ID Application authority"
  fi
  if ! printf '%s\n' "$info" | grep -q 'runtime'; then
    fail "$app was signed without hardened runtime"
  fi
  codesign --verify --deep --strict --verbose=2 "$app"
  xcrun stapler validate "$app"
  syspolicy_check distribution "$app"
}

notarize_and_verify_dmg() {
  local dmg=$1 key_path=$2 key_id=$3 issuer=$4 result
  codesign --verify --strict "$dmg"
  result=$(xcrun notarytool submit "$dmg" \
    --key "$key_path" \
    --key-id "$key_id" \
    --issuer "$issuer" \
    --wait \
    --timeout 30m \
    --output-format json)
  if ! jq -e '.status == "Accepted"' <<<"$result" >/dev/null; then
    printf '%s\n' "$result" >&2
    fail "Apple notary service did not accept $dmg"
  fi
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
}

action=${1:-}
case "$action" in
  load-creds)
    [[ "$#" -eq 2 ]] || fail "usage: macos-apple-signing.sh load-creds <kms-script>"
    kms_script=$2
    if [[ "${APPLE_SIGNING_IDENTITY:-}" == "-" ]]; then
      fail "APPLE_SIGNING_IDENTITY='-' (ad-hoc) is forbidden in production releases"
    fi
    for var in \
      APPLE_CERTIFICATE \
      APPLE_CERTIFICATE_PASSWORD \
      APPLE_API_ISSUER \
      APPLE_API_KEY \
      APPLE_API_PRIVATE_KEY
    do
      load_secret_or_kms "$kms_script" "$var"
    done
    ;;
  verify-and-notarize)
    [[ "$#" -eq 3 ]] || fail "usage: macos-apple-signing.sh verify-and-notarize <tauri-target> <app-src-dir>"
    tauri_target=$2
    app_src=$3
    if [[ "${APPLE_SIGNING_IDENTITY:-}" == "-" ]]; then
      fail "APPLE_SIGNING_IDENTITY='-' (ad-hoc) is forbidden in production releases"
    fi
    : "${APPLE_CERTIFICATE:?Configure Developer ID Application .p12 (base64)}"
    : "${APPLE_CERTIFICATE_PASSWORD:?Configure .p12 export password}"
    : "${APPLE_API_ISSUER:?Configure App Store Connect issuer ID}"
    : "${APPLE_API_KEY:?Configure App Store Connect key ID}"
    : "${APPLE_API_PRIVATE_KEY:?Configure App Store Connect .p8 private key}"

    notary_dir=$(mktemp -d "${RUNNER_TEMP:-/tmp}/apple-notary.XXXXXX")
    trap 'rm -rf "$notary_dir"' EXIT
    export APPLE_API_KEY_PATH="$notary_dir/AuthKey.p8"
    (umask 077; printf '%s\n' "$APPLE_API_PRIVATE_KEY" > "$APPLE_API_KEY_PATH")
    unset APPLE_API_PRIVATE_KEY

    (
      cd "$app_src/desktop"
      pnpm exec tauri build --ci --target "$tauri_target" --bundles app,dmg
    )

    bundle="$app_src/desktop/src-tauri/target/$tauri_target/release/bundle"
    set -- "$bundle"/macos/*.app
    [[ "$#" -eq 1 && -d "$1" ]] || fail "expected one macOS .app in $bundle/macos"
    app=$1
    verify_app_signature "$app"

    set -- "$bundle"/dmg/*.dmg
    [[ "$#" -eq 1 && -f "$1" ]] || fail "expected one macOS .dmg in $bundle/dmg"
    dmg=$1
    notarize_and_verify_dmg "$dmg" "$APPLE_API_KEY_PATH" "$APPLE_API_KEY" "$APPLE_API_ISSUER"
    ;;
  *)
    fail "usage: macos-apple-signing.sh <load-creds|verify-and-notarize> ..."
    ;;
esac

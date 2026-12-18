#!/usr/bin/env bash
# Isolated post-build macOS Developer ID signing, notarization, and stapling.
#
#   macos-apple-signing.sh sign-and-notarize <app-bundle> <output-dmg> [entitlements-plist]
#   macos-apple-signing.sh verify-app <app-bundle>
#   macos-apple-signing.sh verify-dmg <dmg-file>
#
# Security guarantees:
# - Executes strictly post-build against an already-built immutable .app bundle;
#   never runs pnpm/npm/cargo/vite/tauri build and never writes APPLE_* to GITHUB_ENV.
# - Authenticates to Hanzo KMS exclusively via dedicated scoped principals:
#     * hanzo-desktop-sign   (KMS_SIGN_CLIENT_ID / KMS_SIGN_CLIENT_SECRET)
#     * hanzo-desktop-notary (KMS_NOTARY_CLIENT_ID / KMS_NOTARY_CLIENT_SECRET)
# - Rejects ambient APPLE_* env vars / GitHub Actions secrets fallback and ad-hoc '-'.
# - Imports the Developer ID certificate into an ephemeral keychain and destroys
#   both the keychain and temporary key material immediately in `trap cleanup EXIT`.
set -euo pipefail

fail() {
  printf 'macos-apple-signing: %s\n' "$*" >&2
  exit 1
}

mask_secret() {
  local val=$1
  if [[ -n "$val" && "${GITHUB_ACTIONS:-}" == "true" ]]; then
    printf '::add-mask::%s\n' "$val"
  fi
}

_backoff_sleep() {
  local attempt=$1 base jitter
  base=$((attempt * 3))
  jitter=$(( (RANDOM % 4) + 1 ))
  sleep $((base + jitter))
}

kms_login() {
  local endpoint=$1 client_id=$2 client_secret=$3 attempt body code tok
  for attempt in 1 2 3 4 5 6; do
    body=$(mktemp)
    code=$(curl -sS --connect-timeout 20 --max-time 30 -o "$body" -w '%{http_code}' \
      "$endpoint/v1/kms/auth/login" -H 'Content-Type: application/json' \
      -d "$(jq -nc --arg i "$client_id" --arg s "$client_secret" '{clientId: $i, clientSecret: $s}')" \
      2>/dev/null || printf '000')
    tok=$(jq -r '.accessToken // empty' "$body" 2>/dev/null || true)
    rm -f "$body"
    if [[ "$code" == "200" && -n "$tok" ]]; then
      printf '%s' "$tok"
      return 0
    fi
    printf 'macos-apple-signing: kms login attempt %d/6 returned HTTP %s\n' "$attempt" "$code" >&2
    [[ "$code" == "401" || "$code" == "403" ]] && return 1
    [[ "$attempt" -lt 6 ]] && _backoff_sleep "$attempt"
  done
  return 1
}

kms_read_secret() {
  local endpoint=$1 tok=$2 path=$3 kms_env=${KMS_ENV:-prod} attempt body code val
  for attempt in 1 2 3 4 5 6; do
    body=$(mktemp)
    code=$(curl -sS --connect-timeout 20 --max-time 30 -o "$body" -w '%{http_code}' \
      -H "Authorization: Bearer $tok" \
      "$endpoint/v1/kms/secrets/$path?env=$kms_env" 2>/dev/null || printf '000')
    val=$(jq -r '.value // empty' "$body" 2>/dev/null || true)
    rm -f "$body"
    if [[ "$code" == "200" && -n "$val" ]]; then
      printf '%s' "$val"
      return 0
    fi
    if [[ "$code" == "401" || "$code" == "403" || "$code" == "404" ]]; then
      return 1
    fi
    printf 'macos-apple-signing: kms secret %s attempt %d/6 returned HTTP %s\n' "$path" "$attempt" "$code" >&2
    [[ "$attempt" -lt 6 ]] && _backoff_sleep "$attempt"
  done
  return 1
}

reject_ambient_signing_secrets() {
  if [[ "${APPLE_SIGNING_IDENTITY:-}" == "-" ]]; then
    fail "APPLE_SIGNING_IDENTITY='-' (ad-hoc) is forbidden in production releases"
  fi
  local forbidden
  for forbidden in \
    APPLE_CERTIFICATE \
    APPLE_CERTIFICATE_PASSWORD \
    APPLE_API_ISSUER \
    APPLE_API_KEY \
    APPLE_API_PRIVATE_KEY \
    KMS_CLIENT_SECRET
  do
    if [[ -n "${!forbidden:-}" ]]; then
      fail "ambient $forbidden is forbidden; production macOS signing must authenticate exclusively via scoped KMS principals (${KMS_SIGN_PRINCIPAL:-hanzo-desktop-sign}, ${KMS_NOTARY_PRINCIPAL:-hanzo-desktop-notary}) with no GitHub secrets fallback"
    fi
  done
}

verify_app_signature() {
  local app=$1 info
  [[ -d "$app" ]] || fail "missing .app bundle: $app"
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

verify_dmg_signature() {
  local dmg=$1
  [[ -f "$dmg" ]] || fail "missing .dmg file: $dmg"
  codesign --verify --strict "$dmg"
  xcrun stapler validate "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
}

sign_app_bundle() {
  local app=$1 keychain_path=$2 identity=$3 entitlements=${4:-}
  [[ "$identity" != "-" ]] || fail "ad-hoc signing identity '-' is forbidden"

  local sign_args=(--force --options runtime --timestamp --keychain "$keychain_path" --sign "$identity")
  local ent_args=()
  if [[ -n "$entitlements" ]]; then
    [[ -f "$entitlements" ]] || fail "missing entitlements plist: $entitlements"
    ent_args=(--entitlements "$entitlements")
  fi

  # Sign nested Mach-O libraries, frameworks, plugins, and sidecar binaries inside-out.
  local item
  while IFS= read -r -d '' item; do
    codesign "${sign_args[@]}" "$item"
  done < <(find "$app/Contents" -type f \( -name '*.dylib' -o -name '*.so' \) -print0)

  if [[ -d "$app/Contents/MacOS" ]]; then
    while IFS= read -r -d '' item; do
      codesign "${sign_args[@]}" "${ent_args[@]}" "$item"
    done < <(find "$app/Contents/MacOS" -type f -perm -111 -print0)
  fi

  while IFS= read -r -d '' item; do
    codesign "${sign_args[@]}" "${ent_args[@]}" "$item"
  done < <(find "$app/Contents" -depth -type d \( -name '*.framework' -o -name '*.xpc' -o -name '*.appex' -o -name '*.app' \) -print0)

  codesign "${sign_args[@]}" "${ent_args[@]}" "$app"

  local info
  info=$(codesign -dv --verbose=2 "$app" 2>&1) || fail "post-sign codesign inspection failed for $app"
  if printf '%s\n' "$info" | grep -qiE 'Signature=adhoc|flags=.*adhoc'; then
    fail "$app is ad-hoc signed after Developer ID signing"
  fi
  if ! printf '%s\n' "$info" | grep -q 'Authority=Developer ID Application:'; then
    fail "$app is missing Developer ID Application authority after signing"
  fi
  if ! printf '%s\n' "$info" | grep -q 'runtime'; then
    fail "$app was signed without hardened runtime"
  fi
  codesign --verify --deep --strict --verbose=2 "$app"
}

notarize_and_staple_app() {
  local app=$1 key_path=$2 key_id=$3 issuer=$4 work_dir=$5
  local zip_path="$work_dir/app-notary.zip" result
  rm -f "$zip_path"
  ditto -c -k --keepParent "$app" "$zip_path"
  result=$(xcrun notarytool submit "$zip_path" \
    --key "$key_path" \
    --key-id "$key_id" \
    --issuer "$issuer" \
    --wait \
    --timeout 30m \
    --output-format json)
  rm -f "$zip_path"
  if ! jq -e '.status == "Accepted"' <<<"$result" >/dev/null; then
    printf '%s\n' "$result" >&2
    fail "Apple notary service did not accept $app"
  fi
  xcrun stapler staple "$app"
  verify_app_signature "$app"
}

build_sign_and_notarize_dmg() {
  local app=$1 output_dmg=$2 keychain_path=$3 identity=$4 key_path=$5 key_id=$6 issuer=$7 work_dir=$8
  local stage="$work_dir/dmg-stage" result
  rm -rf "$stage"
  mkdir -p "$stage" "$(dirname "$output_dmg")"
  ditto "$app" "$stage/$(basename "$app")"
  ln -s /Applications "$stage/Applications"
  hdiutil create -volname "Hanzo Desktop" -srcfolder "$stage" -ov -format UDZO "$output_dmg" >/dev/null
  rm -rf "$stage"

  codesign --force --timestamp --keychain "$keychain_path" --sign "$identity" "$output_dmg"
  codesign --verify --strict "$output_dmg"

  result=$(xcrun notarytool submit "$output_dmg" \
    --key "$key_path" \
    --key-id "$key_id" \
    --issuer "$issuer" \
    --wait \
    --timeout 30m \
    --output-format json)
  if ! jq -e '.status == "Accepted"' <<<"$result" >/dev/null; then
    printf '%s\n' "$result" >&2
    fail "Apple notary service did not accept $output_dmg"
  fi
  xcrun stapler staple "$output_dmg"
  verify_dmg_signature "$output_dmg"
}

cmd_sign_and_notarize() {
  [[ "$#" -eq 2 || "$#" -eq 3 ]] \
    || fail "usage: macos-apple-signing.sh sign-and-notarize <app-bundle> <output-dmg> [entitlements-plist]"
  local app=$1 output_dmg=$2 entitlements=${3:-}

  reject_ambient_signing_secrets

  [[ -d "$app" && "$app" == *.app ]] || fail "expected an existing .app bundle directory (got: $app)"
  if [[ -n "$entitlements" ]]; then
    [[ -f "$entitlements" ]] || fail "missing entitlements plist: $entitlements"
  fi

  local endpoint="${KMS_ENDPOINT:-https://kms.hanzo.ai}"
  local sign_principal="${KMS_SIGN_PRINCIPAL:-hanzo-desktop-sign}"
  local notary_principal="${KMS_NOTARY_PRINCIPAL:-hanzo-desktop-notary}"

  local sign_cid="${KMS_SIGN_CLIENT_ID:-}" sign_csec="${KMS_SIGN_CLIENT_SECRET:-}"
  local notary_cid="${KMS_NOTARY_CLIENT_ID:-}" notary_csec="${KMS_NOTARY_CLIENT_SECRET:-}"

  [[ -n "$sign_cid" && -n "$sign_csec" ]] \
    || fail "missing scoped KMS credentials for principal '$sign_principal' (configure KMS_SIGN_CLIENT_ID and KMS_SIGN_CLIENT_SECRET; GitHub secrets fallback is forbidden)"
  [[ -n "$notary_cid" && -n "$notary_csec" ]] \
    || fail "missing scoped KMS credentials for principal '$notary_principal' (configure KMS_NOTARY_CLIENT_ID and KMS_NOTARY_CLIENT_SECRET; GitHub secrets fallback is forbidden)"

  # Ephemeral workspace and keychain — always destroyed on EXIT.
  work_dir=""
  keychain_path=""
  prev_keychains=()

  cleanup() {
    local rc=$?
    if [[ "${#prev_keychains[@]}" -gt 0 ]]; then
      security list-keychains -d user -s "${prev_keychains[@]}" >/dev/null 2>&1 || true
    fi
    if [[ -n "${keychain_path:-}" && -f "$keychain_path" ]]; then
      security delete-keychain "$keychain_path" >/dev/null 2>&1 || true
    fi
    if [[ -n "${work_dir:-}" ]]; then
      rm -rf "$work_dir"
    fi
    exit "$rc"
  }
  trap cleanup EXIT

  work_dir=$(mktemp -d "${RUNNER_TEMP:-/tmp}/hanzo-macos-sign.XXXXXX")
  chmod 700 "$work_dir"

  # 1. Fetch Developer ID certificate exclusively via scoped `hanzo-desktop-sign` principal.
  local sign_tok cert_b64 cert_pass
  sign_tok=$(kms_login "$endpoint" "$sign_cid" "$sign_csec") \
    || fail "KMS login failed for principal '$sign_principal'"
  mask_secret "$sign_tok"

  cert_b64=$(kms_read_secret "$endpoint" "$sign_tok" "desktop/APPLE_CERTIFICATE") \
    || fail "missing desktop/APPLE_CERTIFICATE in KMS for principal '$sign_principal'"
  mask_secret "$cert_b64"

  cert_pass=$(kms_read_secret "$endpoint" "$sign_tok" "desktop/APPLE_CERTIFICATE_PASSWORD") \
    || fail "missing desktop/APPLE_CERTIFICATE_PASSWORD in KMS for principal '$sign_principal'"
  mask_secret "$cert_pass"
  unset sign_tok

  # 2. Import Developer ID .p12 into an ephemeral keychain (never touching the build env).
  keychain_path="$work_dir/signing.keychain-db"
  local kc_pass p12_path
  kc_pass=$(openssl rand -hex 24)
  mask_secret "$kc_pass"
  p12_path="$work_dir/developer-id.p12"

  (
    umask 077
    python3 - "$cert_b64" "$p12_path" <<'PY'
import base64, sys
from pathlib import Path
Path(sys.argv[2]).write_bytes(base64.b64decode(sys.argv[1]))
PY
  )
  unset cert_b64

  while IFS= read -r kc; do
    kc=${kc#*\"}
    kc=${kc%\"*}
    [[ -n "$kc" ]] && prev_keychains+=("$kc")
  done < <(security list-keychains -d user)

  security create-keychain -p "$kc_pass" "$keychain_path"
  security set-keychain-settings -lut 21600 "$keychain_path"
  security unlock-keychain -p "$kc_pass" "$keychain_path"
  security import "$p12_path" -k "$keychain_path" -P "$cert_pass" -f pkcs12 \
    -T /usr/bin/codesign -T /usr/bin/security >/dev/null
  rm -f "$p12_path"
  unset cert_pass

  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$kc_pass" "$keychain_path" >/dev/null
  unset kc_pass

  security list-keychains -d user -s "$keychain_path" "${prev_keychains[@]}"

  local identity
  identity=$(security find-identity -v -p codesigning "$keychain_path" \
    | sed -nE 's/.*"(Developer ID Application:[^"]+)".*/\1/p' | head -n 1)
  [[ -n "$identity" ]] \
    || fail "imported .p12 does not contain a valid 'Developer ID Application:' signing identity"

  # 3. Sign already-built .app bundle inside-out with hardened runtime.
  sign_app_bundle "$app" "$keychain_path" "$identity" "$entitlements"

  # 4. Fetch App Store Connect notary credentials exclusively via scoped `hanzo-desktop-notary` principal.
  local notary_tok api_issuer api_key api_priv_key key_path
  notary_tok=$(kms_login "$endpoint" "$notary_cid" "$notary_csec") \
    || fail "KMS login failed for principal '$notary_principal'"
  mask_secret "$notary_tok"

  api_issuer=$(kms_read_secret "$endpoint" "$notary_tok" "desktop/APPLE_API_ISSUER") \
    || fail "missing desktop/APPLE_API_ISSUER in KMS for principal '$notary_principal'"
  mask_secret "$api_issuer"

  api_key=$(kms_read_secret "$endpoint" "$notary_tok" "desktop/APPLE_API_KEY") \
    || fail "missing desktop/APPLE_API_KEY in KMS for principal '$notary_principal'"
  mask_secret "$api_key"

  api_priv_key=$(kms_read_secret "$endpoint" "$notary_tok" "desktop/APPLE_API_PRIVATE_KEY") \
    || fail "missing desktop/APPLE_API_PRIVATE_KEY in KMS for principal '$notary_principal'"
  mask_secret "$api_priv_key"
  unset notary_tok

  key_path="$work_dir/AuthKey.p8"
  (umask 077; printf '%s\n' "$api_priv_key" > "$key_path")
  unset api_priv_key

  # 5. Notarize, staple, and verify .app; then package, sign, notarize, staple, and verify .dmg.
  notarize_and_staple_app "$app" "$key_path" "$api_key" "$api_issuer" "$work_dir"
  build_sign_and_notarize_dmg "$app" "$output_dmg" "$keychain_path" "$identity" "$key_path" "$api_key" "$api_issuer" "$work_dir"
}

action=${1:-}
shift || true
case "$action" in
  sign-and-notarize) cmd_sign_and_notarize "$@" ;;
  verify-app)
    [[ "$#" -eq 1 ]] || fail "usage: macos-apple-signing.sh verify-app <app-bundle>"
    verify_app_signature "$1"
    ;;
  verify-dmg)
    [[ "$#" -eq 1 ]] || fail "usage: macos-apple-signing.sh verify-dmg <dmg-file>"
    verify_dmg_signature "$1"
    ;;
  *)
    fail "usage: macos-apple-signing.sh <sign-and-notarize|verify-app|verify-dmg> ..."
    ;;
esac

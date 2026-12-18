#!/usr/bin/env bash
# Sign only a checked and extracted app.
set -euo pipefail
umask 077
fail() { echo "macOS signing: $*" >&2; exit 1; }
[[ "${1:-}" == verify-and-notarize ]] || fail "expected verify-and-notarize"
[[ "${APPLE_SIGNING_IDENTITY:-}" != "-" ]] || fail "ad-hoc identity refused"
: "${APPLE_CERTIFICATE:?missing .p12}" "${APPLE_CERTIFICATE_PASSWORD:?missing password}"
: "${APPLE_API_KEY:?missing key id}" "${APPLE_API_ISSUER:?missing issuer}" "${APPLE_API_PRIVATE_KEY:?missing .p8}"
: "${RUNNER_TEMP:?}" "${V:?}"
tmp=$(mktemp -d "$RUNNER_TEMP/apple.XXXXXX")
keychain="$tmp/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT
printf '%s' "$APPLE_CERTIFICATE" | base64 -D > "$tmp/cert.p12"
printf '%s\n' "$APPLE_API_PRIVATE_KEY" > "$tmp/key.p8"
unset APPLE_API_PRIVATE_KEY APPLE_CERTIFICATE
pass=$(openssl rand -hex 32)
security create-keychain -p "$pass" "$keychain"
security set-keychain-settings -lut 14400 "$keychain"
security unlock-keychain -p "$pass" "$keychain"
security import "$tmp/cert.p12" -k "$keychain" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
rm "$tmp/cert.p12"
unset APPLE_CERTIFICATE_PASSWORD
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$keychain" >/dev/null
unset pass
identity=$(security find-identity -v -p codesigning "$keychain" | awk '/"Developer ID Application:/ {print $2}')
[[ "$identity" =~ ^[A-Fa-f0-9]{40}$ ]] || fail "expected one Developer ID Application"

sign() {
  codesign --force --sign "$identity" --keychain "$keychain" --timestamp "$@"
}
notarize() {
  local result
  result=$(xcrun notarytool submit "$1" --key "$tmp/key.p8" --key-id "$APPLE_API_KEY" \
    --issuer "$APPLE_API_ISSUER" --wait --timeout 30m --output-format json)
  jq -e '.status == "Accepted"' <<<"$result" >/dev/null || fail "notarization rejected"
  xcrun stapler staple "$2"
  xcrun stapler validate "$2"
}

for arch in aarch64 x64 universal; do
  app="$RUNNER_TEMP/$arch/Hanzo.app"
  dmg="$RUNNER_TEMP/dist/Hanzo_Desktop_${V}_$arch.dmg"
  case "$arch" in
    aarch64) target=aarch64-apple-darwin ;;
    x64) target=x86_64-apple-darwin ;;
    universal) target=universal-apple-darwin ;;
  esac
  bash scripts/macos-hanzod.sh verify "$target" "$app"
  sign --options runtime "$app/Contents/MacOS/hanzod"
  sign --options runtime --entitlements scripts/release-entitlements.plist "$app"
  info=$(codesign -dv --verbose=2 "$app" 2>&1)
  [[ "$info" == *"Authority=Developer ID Application:"* && "$info" == *runtime* && "$info" != *"Signature=adhoc"* ]] \
    || fail "missing Developer ID or hardened runtime"
  codesign --verify --deep --strict --verbose=2 "$app"
  ditto -c -k --keepParent "$app" "$tmp/$arch.zip"
  notarize "$tmp/$arch.zip" "$app"
  syspolicy_check distribution "$app"
  mkdir "$tmp/$arch"
  ditto "$app" "$tmp/$arch/Hanzo.app"
  ln -s /Applications "$tmp/$arch/Applications"
  hdiutil create -volname Hanzo -srcfolder "$tmp/$arch" -format UDZO "$dmg"
  sign "$dmg"
  codesign --verify --strict "$dmg"
  notarize "$dmg" "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
  if [[ "$arch" == universal ]]; then
    tar -czf "$RUNNER_TEMP/dist/Hanzo_Desktop_${V}_universal.app.tar.gz" -C "$RUNNER_TEMP/$arch" Hanzo.app
  fi
done

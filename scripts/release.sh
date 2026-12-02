#!/usr/bin/env bash
# Single GitHub Release helper for hanzoai/desktop.
#
#   release.sh meta <version> <app_ref>
#   release.sh fetch <app_ref> <version> <dest>
#   release.sh upload <release_id> <file>...
#   release.sh publish <release_id> <tag> <version> <prerelease>
set -euo pipefail

api_base="${GITHUB_API_URL:-https://api.github.com}/repos/${GITHUB_REPOSITORY:-hanzoai/desktop}"
upload_base="https://uploads.github.com/repos/${GITHUB_REPOSITORY:-hanzoai/desktop}"

api() {
  curl -fsS --retry 3 \
    -H "Authorization: Bearer $GITHUB_TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" "$@"
}

release_assets() { api "$api_base/releases/$1/assets?per_page=100"; }

asset_put() {
  local rid=$1 file=$2 name size aid got try
  name=$(basename "$file")
  size=$(wc -c < "$file" | tr -d ' ')
  for try in 1 2 3 4 5 6; do
    for aid in $(release_assets "$rid" | jq -r --arg n "$name" '.[] | select(.name == $n) | .id'); do
      api -X DELETE "$api_base/releases/assets/$aid" >/dev/null
    done
    if curl -fsS --max-time 3000 -X POST -o /dev/null \
        -H "Authorization: Bearer $GITHUB_TOKEN" \
        -H "Content-Type: application/octet-stream" \
        --data-binary @"$file" \
        "$upload_base/releases/$rid/assets?name=$(jq -rn --arg n "$name" '$n|@uri')"; then
      got=$(release_assets "$rid" | jq -r --arg n "$name" '.[] | select(.name == $n) | .size')
      if [ "$got" = "$size" ]; then
        echo "uploaded $name ($size bytes)"
        return 0
      fi
    fi
    echo "upload of $name failed (try $try)" >&2
    sleep $((try * 10))
  done
  return 1
}

cmd_meta() {
  local input_version=$1 input_ref=$2 version tag prerelease rid="" page=1 out
  version="${input_version#v}"
  echo "$version" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$' \
    || { echo "::error::invalid semver version: $input_version" >&2; exit 1; }
  echo "$input_ref" | grep -qE '^[A-Za-z0-9._/-]+$' \
    || { echo "::error::invalid app_ref: $input_ref" >&2; exit 1; }

  tag="v${version}"
  prerelease=false
  case "$version" in *-*) prerelease=true ;; esac

  while :; do
    out=$(api "$api_base/releases?per_page=100&page=$page")
    rid=$(jq -r --arg t "$tag" '[.[] | select(.tag_name == $t)][0].id // empty' <<<"$out")
    [ -z "$rid" ] || break
    [ "$(jq length <<<"$out")" -eq 100 ] || break
    page=$((page + 1))
  done

  if [ -z "$rid" ]; then
    rid=$(api -X POST "$api_base/releases" -H 'Content-Type: application/json' -d "$(jq -nc \
      --arg t "$tag" --arg n "Hanzo Desktop $tag" --argjson pre "$prerelease" \
      '{tag_name: $t, name: $n, draft: true, prerelease: $pre, target_commitish: "main", generate_release_notes: true}')" | jq -r .id)
  fi

  {
    echo "tag=$tag"
    echo "version=$version"
    echo "prerelease=$prerelease"
    echo "release=$rid"
    echo "app_ref=$input_ref"
  } >> "$GITHUB_OUTPUT"
  echo "release: $tag (release $rid, ref $input_ref)"
}

cmd_fetch() {
  local app_ref=$1 version=$2 dest=$3 endpoint kms_tok clone_tok dec
  endpoint="${KMS_ENDPOINT:-https://kms.hanzo.ai}"
  kms_tok=$(curl -fsS --retry 3 "$endpoint/v1/kms/auth/login" -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg i "$KMS_CLIENT_ID" --arg s "$KMS_CLIENT_SECRET" '{clientId: $i, clientSecret: $s}')" \
    | jq -r '.accessToken // empty')
  [ -n "$kms_tok" ] || { echo "::error::KMS login refused" >&2; exit 1; }
  echo "::add-mask::$kms_tok"

  clone_tok=$(curl -fsS --retry 3 -H "Authorization: Bearer $kms_tok" \
    "$endpoint/v1/kms/secrets/deploy/GITHUB_TOKEN?env=prod" | jq -r '.value // empty' || true)
  [ -z "$clone_tok" ] || echo "::add-mask::$clone_tok"
  [ -n "$clone_tok" ] || clone_tok="${FALLBACK_PAT:-}"
  [ -n "$clone_tok" ] || { echo "::error::no deploy token available" >&2; exit 1; }

  rm -rf "$dest"
  if ! GIT_CONFIG_COUNT=1 \
       GIT_CONFIG_KEY_0="url.https://x-access-token:${clone_tok}@github.com/.insteadOf" \
       GIT_CONFIG_VALUE_0="https://github.com/" \
       git clone --depth 1 --branch "$app_ref" https://github.com/hanzo-inc/app.git "$dest"; then
    if [ -n "${FALLBACK_PAT:-}" ] && [ "$clone_tok" != "$FALLBACK_PAT" ]; then
      rm -rf "$dest"
      GIT_CONFIG_COUNT=1 \
      GIT_CONFIG_KEY_0="url.https://x-access-token:${FALLBACK_PAT}@github.com/.insteadOf" \
      GIT_CONFIG_VALUE_0="https://github.com/" \
        git clone --depth 1 --branch "$app_ref" https://github.com/hanzo-inc/app.git "$dest"
    else
      exit 1
    fi
  fi

  dec=$(jq -r .version "$dest/desktop/package.json")
  [ "$dec" = "$version" ] || { echo "::error::desktop/package.json declares $dec, expected $version" >&2; exit 1; }
}

cmd_upload() {
  local rid=$1 f
  shift
  for f in "$@"; do
    asset_put "$rid" "$f"
  done
}

cmd_publish() {
  local rid=$1 tag=$2 v=$3 pre=$4 have missing=0 out tries=60 pause=10 withdigest assets base platforms latest
  have=$(release_assets "$rid" | jq -r '.[].name')
  for n in \
    "Hanzo_Desktop_${v}_aarch64.dmg" \
    "Hanzo_Desktop_${v}_x64.dmg" \
    "Hanzo_Desktop_${v}_universal.dmg" \
    "Hanzo_Desktop_${v}_universal.app.tar.gz" "Hanzo_Desktop_${v}_universal.app.tar.gz.sig" \
    "Hanzo_Desktop_${v}_amd64.AppImage" "Hanzo_Desktop_${v}_amd64.AppImage.sig" \
    "Hanzo_Desktop_${v}_arm64.AppImage" "Hanzo_Desktop_${v}_arm64.AppImage.sig" \
    "Hanzo_Desktop_${v}_amd64.deb" "Hanzo_Desktop_${v}_arm64.deb" \
    "Hanzo_Desktop-${v}-1.x86_64.rpm" "Hanzo_Desktop-${v}-1.aarch64.rpm" \
    "Hanzo_Desktop_${v}_x64-setup.exe" "Hanzo_Desktop_${v}_x64-setup.exe.sig" \
    "Hanzo_Desktop_${v}_x64-portable.zip"; do
    grep -qxF "$n" <<<"$have" || { echo "::error::$n is not on the release"; missing=1; }
  done
  [ "$missing" -eq 0 ] || exit 1

  out=$(mktemp -d)
  trap 'rm -rf "${out:-}"' EXIT
  withdigest='select(.name != "SHA256SUMS" and .name != "latest.json")'
  for try in $(seq "$tries"); do
    assets=$(release_assets "$rid")
    jq -e "all(.[] | $withdigest; (.digest // \"\") | startswith(\"sha256:\"))" <<<"$assets" >/dev/null && break
    [ "$try" -lt "$tries" ] || { echo "::error::missing sha256 digest after $tries tries" >&2; exit 1; }
    sleep "$pause"
  done

  jq -r '.[] | select(.name != "SHA256SUMS" and .name != "latest.json")
         | "\(.digest[7:])  \(.name)"' <<<"$assets" | LC_ALL=C sort -k2 > "$out/SHA256SUMS"

  has() { jq -e --arg n "$1" 'any(.[]; .name == $n)' <<<"$assets" >/dev/null; }
  sig() {
    local id
    id=$(jq -r --arg n "$1.sig" '.[] | select(.name == $n) | .id' <<<"$assets")
    curl -fsSL --retry 3 -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/octet-stream" \
      "$api_base/releases/assets/$id" | tr -d '\n'
  }

  base="https://github.com/${GITHUB_REPOSITORY:-hanzoai/desktop}/releases/download/${tag}"
  platforms='{}'
  while read -r bundle keys; do
    has "$bundle" && has "$bundle.sig" || continue
    s=$(sig "$bundle")
    for key in $keys; do
      platforms=$(jq --arg k "$key" --arg s "$s" --arg u "$base/$bundle" \
        '. + {($k): {signature: $s, url: $u}}' <<<"$platforms")
    done
  done <<LIST
Hanzo_Desktop_${v}_amd64.AppImage linux-x86_64 linux-x86_64-appimage
Hanzo_Desktop_${v}_arm64.AppImage linux-aarch64 linux-aarch64-appimage
Hanzo_Desktop_${v}_amd64.deb linux-x86_64-deb
Hanzo_Desktop_${v}_arm64.deb linux-aarch64-deb
Hanzo_Desktop-${v}-1.x86_64.rpm linux-x86_64-rpm
Hanzo_Desktop-${v}-1.aarch64.rpm linux-aarch64-rpm
Hanzo_Desktop_${v}_x64-setup.exe windows-x86_64 windows-x86_64-nsis
Hanzo_Desktop_${v}_universal.app.tar.gz darwin-aarch64 darwin-x86_64 darwin-aarch64-app darwin-x86_64-app
LIST

  jq -n --arg v "$v" --arg n "Hanzo Desktop $v" --arg d "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --argjson p "$platforms" '{version: $v, notes: $n, pub_date: $d, platforms: $p}' > "$out/latest.json"

  asset_put "$rid" "$out/SHA256SUMS"
  asset_put "$rid" "$out/latest.json"
  echo "latest.json platforms: $(jq -r '.platforms | keys | join(", ")' "$out/latest.json")"
  rm -rf "$out"

  latest="true"; [ "$pre" = "false" ] || latest="false"
  api -X PATCH "$api_base/releases/$rid" -H 'Content-Type: application/json' \
    -d "$(jq -nc --argjson pre "$pre" --arg l "$latest" '{draft: false, prerelease: $pre, make_latest: $l}')" >/dev/null
  echo "published $tag"
}

cmd=${1:-}; shift || true
case "$cmd" in
  meta) cmd_meta "$@" ;;
  fetch) cmd_fetch "$@" ;;
  upload) cmd_upload "$@" ;;
  publish) cmd_publish "$@" ;;
  *) echo "usage: release.sh <meta|fetch|upload|publish> ..." >&2; exit 1 ;;
esac

#!/usr/bin/env bash
# Single GitHub Release helper for hanzoai/desktop.
#
#   release.sh meta <version> <app_ref>
#   release.sh fetch <app_ref> <version> <dest>
#   release.sh draft <version> <prerelease>
#   release.sh upload <release_id> <file>...
#   release.sh publish <release_id> <tag> <version> <prerelease>
set -euo pipefail

api_base="${GITHUB_API_URL:-https://api.github.com}/repos/${GITHUB_REPOSITORY:-hanzoai/desktop}"
upload_base="https://uploads.github.com/repos/${GITHUB_REPOSITORY:-hanzoai/desktop}"

api() {
  curl -fsS --retry 5 --retry-delay 3 --retry-all-errors --connect-timeout 20 --max-time 60 \
    -H "Authorization: Bearer $GITHUB_TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" "$@"
}

_backoff_sleep() {
  local attempt=$1 base jitter
  base=$((attempt * 3))
  jitter=$(( (RANDOM % 4) + 1 ))
  sleep $((base + jitter))
}

check_ref() {
  [[ "$1" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::app_ref must be a full commit SHA" >&2; exit 1; }
}

release_assets() { api "$api_base/releases/$1/assets?per_page=100"; }

asset_put() {
  local rid=$1 file=$2 name size aid got try digest
  name=$(basename "$file")
  digest=$(sha256sum "$file" | cut -d" " -f1)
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
      got=$(release_assets "$rid" | jq -r --arg n "$name" '.[] | select(.name == $n) | [(.size|tostring), .digest] | join(" ")')
      if [ "$got" = "$size sha256:$digest" ]; then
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
  local input_version=$1 input_ref=$2 version tag prerelease
  version="${input_version#v}"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] \
    || { echo "::error::invalid semver version" >&2; exit 1; }
  check_ref "$input_ref"

  tag="v${version}"
  prerelease=false
  case "$version" in *-*) prerelease=true ;; esac

  {
    echo "tag=$tag"
    echo "version=$version"
    echo "prerelease=$prerelease"
    echo "app_ref=$input_ref"
  } >> "$GITHUB_OUTPUT"
}

cmd_draft() {
  local version=$1 tag="v$1" prerelease=$2 page=1 out rid=""
  check_ref "$GITHUB_SHA"
  while :; do
    out=$(api "$api_base/releases?per_page=100&page=$page")
    rid=$(jq -r --arg t "$tag" '[.[] | select(.tag_name == $t)][0].id // empty' <<<"$out")
    [ -z "$rid" ] || { echo "::error::release $tag already exists, inspect it before retry" >&2; exit 1; }
    [ "$(jq length <<<"$out")" -eq 100 ] || break
    page=$((page + 1))
  done

  rid=$(api -X POST "$api_base/releases" -H 'Content-Type: application/json' -d "$(jq -nc \
    --arg sha "$GITHUB_SHA" --arg t "$tag" --arg n "Hanzo Desktop $tag" --argjson pre "$prerelease" \
    '{tag_name: $t, name: $n, draft: true, prerelease: $pre, target_commitish: $sha, generate_release_notes: true}')" | jq -r .id)
  [[ "$rid" =~ ^[0-9]+$ ]]
  echo "release=$rid" >> "$GITHUB_OUTPUT"
}

cmd_fetch() {
  local app_ref=$1 version=$2 dest=$3 dec auth attempt
  check_ref "$app_ref"
  : "${DESKTOP_SOURCE_READ_TOKEN:?requires read-only source access}"
  auth=$(printf 'x-access-token:%s' "$DESKTOP_SOURCE_READ_TOKEN" | base64 | tr -d '\r\n')
  unset DESKTOP_SOURCE_READ_TOKEN
  echo "::add-mask::$auth"
  git init --quiet "$dest"
  for attempt in 1 2 3 4 5; do
    if GIT_TERMINAL_PROMPT=0 GIT_CONFIG_COUNT=1 \
       GIT_CONFIG_KEY_0=http.https://github.com/.extraheader \
       GIT_CONFIG_VALUE_0="Authorization: Basic $auth" \
       git -C "$dest" fetch -q --no-tags --depth=1 https://github.com/hanzo-inc/app.git "$app_ref"; then
      break
    fi
    [ "$attempt" -lt 5 ] || exit 1
    _backoff_sleep "$attempt"
  done
  unset auth
  git -C "$dest" checkout -q --detach FETCH_HEAD
  [[ "$(git -C "$dest" rev-parse HEAD)" == "$app_ref" ]] || { echo "::error::app commit mismatch" >&2; exit 1; }

  [[ "$(jq -er .plugins.updater.pubkey "$dest/desktop/src-tauri/tauri.conf.json")" == "$(cat "$(dirname "$0")/release-updater.pub")" ]] || { echo "::error::unexpected updater key" >&2; exit 1; }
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
  local rid=$1 tag=$2 v=$3 pre=$4 dist have missing=0 out tries=60 pause=10 withdigest assets base platforms latest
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
  # Use only verified signatures. Check all GitHub asset digests against the
  # exact release directory, including optional MSIX, before writing metadata.
  dist="${RUNNER_TEMP:?}/dist"
  (cd "$dist" && sha256sum -- * | LC_ALL=C sort -k2) > "$out/local"
  cmp "$out/local" "$out/SHA256SUMS" || { echo "::error::remote assets changed" >&2; exit 1; }
  sig() { tr -d '\n' < "$dist/$1.sig"; }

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
  draft) cmd_draft "$@" ;;
  meta) cmd_meta "$@" ;;
  fetch) cmd_fetch "$@" ;;
  upload) cmd_upload "$@" ;;
  publish) cmd_publish "$@" ;;
  *) echo "usage: release.sh <meta|fetch|draft|upload|publish> ..." >&2; exit 1 ;;
esac

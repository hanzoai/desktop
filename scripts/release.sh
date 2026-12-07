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

_kms_login() {
  local endpoint=$1 attempt body code tok
  for attempt in 1 2 3 4 5 6; do
    body=$(mktemp)
    code=$(curl -sS --connect-timeout 20 --max-time 30 -o "$body" -w '%{http_code}' \
      "$endpoint/v1/kms/auth/login" -H 'Content-Type: application/json' \
      -d "$(jq -nc --arg i "$KMS_CLIENT_ID" --arg s "$KMS_CLIENT_SECRET" '{clientId: $i, clientSecret: $s}')" \
      2>/dev/null || printf '000')
    tok=$(jq -r '.accessToken // empty' "$body" 2>/dev/null || true)
    if [ "$code" = "200" ] && [ -n "$tok" ]; then
      rm -f "$body"
      printf '%s' "$tok"
      return 0
    fi
    echo "kms login attempt $attempt/6 returned HTTP $code" >&2
    rm -f "$body"
    [ "$attempt" -lt 6 ] && _backoff_sleep "$attempt"
  done
  return 1
}

_kms_secret() {
  local endpoint=$1 tok=$2 path=$3 attempt body code val
  for attempt in 1 2 3 4 5 6; do
    body=$(mktemp)
    code=$(curl -sS --connect-timeout 20 --max-time 30 -o "$body" -w '%{http_code}' \
      -H "Authorization: Bearer $tok" \
      "$endpoint/v1/kms/secrets/$path?env=prod" 2>/dev/null || printf '000')
    val=$(jq -r '.value // empty' "$body" 2>/dev/null || true)
    if [ "$code" = "200" ] && [ -n "$val" ]; then
      rm -f "$body"
      printf '%s' "$val"
      return 0
    fi
    rm -f "$body"
    if [ "$code" = "404" ]; then
      return 1
    fi
    echo "kms secret $path attempt $attempt/6 returned HTTP $code" >&2
    [ "$attempt" -lt 6 ] && _backoff_sleep "$attempt"
  done
  return 1
}

_clone_with_retries() {
  local label=$1 host=$2 token=$3 repo_url=$4 app_ref=$5 dest=$6 attempt http_ver
  for attempt in 1 2 3 4 5; do
    rm -rf "$dest"
    # Fall back to HTTP/1.1 after attempt 2 to bypass transient HTTP/2 503/56 edge resets.
    http_ver="HTTP/2"
    [ "$attempt" -ge 3 ] && http_ver="HTTP/1.1"
    if GIT_TERMINAL_PROMPT=0 \
       GIT_CONFIG_COUNT=3 \
       GIT_CONFIG_KEY_0="url.https://x-access-token:${token}@${host}/.insteadOf" \
       GIT_CONFIG_VALUE_0="https://${host}/" \
       GIT_CONFIG_KEY_1="http.version" \
       GIT_CONFIG_VALUE_1="$http_ver" \
       GIT_CONFIG_KEY_2="http.lowSpeedLimit" \
       GIT_CONFIG_VALUE_2="1000" \
       git clone --depth 1 --branch "$app_ref" "$repo_url" "$dest"; then
      echo "fetched $app_ref from $label (attempt $attempt, $http_ver)"
      return 0
    fi
    echo "clone from $label failed (attempt $attempt/5, $http_ver)" >&2
    [ "$attempt" -lt 5 ] && _backoff_sleep "$attempt"
  done
  return 1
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
  local app_ref=$1 version=$2 dest=$3 endpoint forge_host kms_tok forge_tok clone_tok dec cloned=0
  endpoint="${KMS_ENDPOINT:-https://kms.hanzo.ai}"
  forge_host="${FORGE_HOST:-git.hanzo.ai}"

  kms_tok=$(_kms_login "$endpoint" || true)
  [ -z "$kms_tok" ] || echo "::add-mask::$kms_tok"

  forge_tok=""
  clone_tok=""
  if [ -n "$kms_tok" ]; then
    forge_tok=$(_kms_secret "$endpoint" "$kms_tok" "deploy/FORGE_TOKEN" || _kms_secret "$endpoint" "$kms_tok" "deploy/GIT_TOKEN" || true)
    [ -z "$forge_tok" ] || echo "::add-mask::$forge_tok"
    clone_tok=$(_kms_secret "$endpoint" "$kms_tok" "deploy/GITHUB_TOKEN" || true)
    [ -z "$clone_tok" ] || echo "::add-mask::$clone_tok"
  else
    echo "::warning::KMS login failed after retries; falling back to repository deploy credentials" >&2
  fi
  [ -n "$clone_tok" ] || clone_tok="${FALLBACK_PAT:-}"

  # Prefer Hanzo Forge when a Forge token is available, then GitHub with KMS token, then FALLBACK_PAT.
  if [ -n "$forge_tok" ]; then
    if _clone_with_retries "Hanzo Forge ($forge_host)" "$forge_host" "$forge_tok" "https://${forge_host}/hanzo-inc/app.git" "$app_ref" "$dest"; then
      cloned=1
    fi
  fi
  if [ "$cloned" -eq 0 ] && [ -n "$clone_tok" ]; then
    if _clone_with_retries "GitHub" "github.com" "$clone_tok" "https://github.com/hanzo-inc/app.git" "$app_ref" "$dest"; then
      cloned=1
    fi
  fi
  if [ "$cloned" -eq 0 ] && [ -n "${FALLBACK_PAT:-}" ] && [ "$clone_tok" != "$FALLBACK_PAT" ]; then
    if _clone_with_retries "GitHub (fallback PAT)" "github.com" "$FALLBACK_PAT" "https://github.com/hanzo-inc/app.git" "$app_ref" "$dest"; then
      cloned=1
    fi
  fi
  [ "$cloned" -eq 1 ] || { echo "::error::failed to fetch hanzo-inc/app@$app_ref from Forge and GitHub after retries" >&2; exit 1; }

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
    curl -fsSL --retry 5 --retry-delay 3 --retry-all-errors --connect-timeout 20 --max-time 60 \
      -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/octet-stream" \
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

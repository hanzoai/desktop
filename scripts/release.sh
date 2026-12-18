#!/usr/bin/env bash
# Single GitHub Release helper for hanzoai/desktop.
#
#   release.sh meta <version> <app_sha>
#   release.sh fetch <app_sha> <version> <dest>
#   release.sh digest <dir> <out_file>
#   release.sh verify-digests <dir> <sums_file>
#   release.sh verify-staging <version> <app_sha> <artifacts_dir> <staging_dir>
#   release.sh publish <tag> <version> <prerelease> <app_sha> <artifacts_dir>
#
# Security guarantees:
# - Production releases require an explicit, immutable 40-char lowercase hex commit SHA
#   ([0-9a-f]{40}); mutable refs (branches like `main`, tags like `v1.2.9`, short SHAs)
#   are rejected in both `meta` and `fetch`.
# - `fetch` verifies the checked-out HEAD SHA and desktop/package.json version, and
#   never uses KMS or signing credentials.
# - `meta`, `fetch`, `digest`, `verify-digests`, and `verify-staging` require zero
#   write permissions and zero signing credentials.
# - `publish` runs with zero signing/KMS credentials and verifies all artifact SHA-256
#   digests and minisign updater signatures before creating or publishing the release.
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
api_base="${GITHUB_API_URL:-https://api.github.com}/repos/${GITHUB_REPOSITORY:-hanzoai/desktop}"
upload_base="https://uploads.github.com/repos/${GITHUB_REPOSITORY:-hanzoai/desktop}"

sha256_file() {
  local f=$1
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$f" | awk '{print $1}'
  else
    shasum -a 256 "$f" | awk '{print $1}'
  fi
}

validate_semver() {
  local v=$1
  if ! [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "::error::invalid semver version: $v" >&2
    return 1
  fi
}

validate_immutable_sha() {
  local ref=$1
  if ! [[ "$ref" =~ ^[0-9a-f]{40}$ ]]; then
    echo "::error::invalid app_ref '$ref': production releases require an explicit immutable 40-char lowercase hexadecimal commit SHA ([0-9a-f]{40}); mutable branches, tags, and short SHAs are forbidden" >&2
    return 1
  fi
}

assert_no_signing_or_kms_creds() {
  local context=$1 var
  for var in \
    KMS_CLIENT_ID \
    KMS_CLIENT_SECRET \
    KMS_SIGN_CLIENT_ID \
    KMS_SIGN_CLIENT_SECRET \
    KMS_NOTARY_CLIENT_ID \
    KMS_NOTARY_CLIENT_SECRET \
    KMS_UPDATE_CLIENT_ID \
    KMS_UPDATE_CLIENT_SECRET \
    APPLE_CERTIFICATE \
    APPLE_CERTIFICATE_PASSWORD \
    APPLE_API_ISSUER \
    APPLE_API_KEY \
    APPLE_API_PRIVATE_KEY \
    TAURI_SIGNING_PRIVATE_KEY \
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD
  do
    if [[ -n "${!var:-}" ]]; then
      echo "::error::forbidden credential $var present during $context (stage isolation violation)" >&2
      return 1
    fi
  done
}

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

_fetch_sha_with_retries() {
  local label=$1 host=$2 token=$3 repo_url=$4 app_sha=$5 dest=$6 attempt http_ver actual_sha
  validate_immutable_sha "$app_sha" || return 1

  for attempt in 1 2 3 4 5; do
    rm -rf "$dest"
    # Fall back to HTTP/1.1 after attempt 2 to bypass transient HTTP/2 503/56 edge resets.
    http_ver="HTTP/2"
    [[ "$attempt" -ge 3 ]] && http_ver="HTTP/1.1"

    mkdir -p "$dest"
    git -C "$dest" init -q
    git -C "$dest" remote add origin "$repo_url"

    local fetch_ok=0
    if [[ -n "$token" && "$repo_url" == https://* ]]; then
      if GIT_TERMINAL_PROMPT=0 \
         GIT_CONFIG_COUNT=3 \
         GIT_CONFIG_KEY_0="url.https://x-access-token:${token}@${host}/.insteadOf" \
         GIT_CONFIG_VALUE_0="https://${host}/" \
         GIT_CONFIG_KEY_1="http.version" \
         GIT_CONFIG_VALUE_1="$http_ver" \
         GIT_CONFIG_KEY_2="http.lowSpeedLimit" \
         GIT_CONFIG_VALUE_2="1000" \
         git -C "$dest" fetch --depth 1 origin "$app_sha"; then
        fetch_ok=1
      fi
    else
      if GIT_TERMINAL_PROMPT=0 \
         GIT_CONFIG_COUNT=2 \
         GIT_CONFIG_KEY_0="http.version" \
         GIT_CONFIG_VALUE_0="$http_ver" \
         GIT_CONFIG_KEY_1="http.lowSpeedLimit" \
         GIT_CONFIG_VALUE_1="1000" \
         git -C "$dest" fetch --depth 1 origin "$app_sha"; then
        fetch_ok=1
      fi
    fi

    if [[ "$fetch_ok" -eq 1 ]]; then
      git -C "$dest" checkout -q --detach FETCH_HEAD
      actual_sha=$(git -C "$dest" rev-parse --verify HEAD)
      if [[ "$actual_sha" != "$app_sha" ]]; then
        echo "::error::checked-out commit $actual_sha does not match required immutable SHA $app_sha" >&2
        rm -rf "$dest"
        return 1
      fi
      echo "fetched immutable commit $app_sha from $label (attempt $attempt, $http_ver)"
      return 0
    fi

    echo "fetch of $app_sha from $label failed (attempt $attempt/5, $http_ver)" >&2
    rm -rf "$dest"
    [[ "$attempt" -lt 5 ]] && _backoff_sleep "$attempt"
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
      if [[ "$got" == "$size" ]]; then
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
  [[ "$#" -eq 2 ]] || { echo "usage: release.sh meta <version> <app_sha>" >&2; exit 1; }
  local input_version=$1 input_ref=$2 version tag prerelease
  assert_no_signing_or_kms_creds "meta"

  version="${input_version#v}"
  validate_semver "$version"
  validate_immutable_sha "$input_ref"

  tag="v${version}"
  prerelease=false
  case "$version" in *-*) prerelease=true ;; esac

  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    {
      echo "tag=$tag"
      echo "version=$version"
      echo "prerelease=$prerelease"
      echo "app_ref=$input_ref"
    } >> "$GITHUB_OUTPUT"
  fi
  echo "release metadata validated: $tag (immutable commit $input_ref, prerelease=$prerelease)"
}

cmd_fetch() {
  [[ "$#" -eq 3 ]] || { echo "usage: release.sh fetch <app_sha> <version> <dest>" >&2; exit 1; }
  local app_ref=$1 version=$2 dest=$3 forge_host cloned=0 actual_sha dec
  assert_no_signing_or_kms_creds "fetch"

  validate_immutable_sha "$app_ref"
  validate_semver "${version#v}"
  version="${version#v}"

  forge_host="${FORGE_HOST:-git.hanzo.ai}"
  local source_tok="${SOURCE_FETCH_TOKEN:-${FALLBACK_PAT:-}}"
  local forge_tok="${FORGE_READ_TOKEN:-}"

  if [[ -n "${SOURCE_REPO_URL:-}" ]]; then
    local custom_host=""
    if [[ "$SOURCE_REPO_URL" =~ ^https://([^/]+)/ ]]; then
      custom_host="${BASH_REMATCH[1]}"
    fi
    if _fetch_sha_with_retries "configured source ($SOURCE_REPO_URL)" "$custom_host" "$source_tok" "$SOURCE_REPO_URL" "$app_ref" "$dest"; then
      cloned=1
    fi
  else
    if [[ -n "$forge_tok" ]]; then
      if _fetch_sha_with_retries "Hanzo Forge ($forge_host)" "$forge_host" "$forge_tok" "https://${forge_host}/hanzo-inc/app.git" "$app_ref" "$dest"; then
        cloned=1
      fi
    fi
    if [[ "$cloned" -eq 0 && -n "$source_tok" ]]; then
      if _fetch_sha_with_retries "GitHub" "github.com" "$source_tok" "https://github.com/hanzo-inc/app.git" "$app_ref" "$dest"; then
        cloned=1
      fi
    fi
  fi

  [[ "$cloned" -eq 1 ]] || { echo "::error::failed to fetch immutable commit hanzo-inc/app@$app_ref" >&2; exit 1; }

  actual_sha=$(git -C "$dest" rev-parse --verify HEAD)
  if [[ "$actual_sha" != "$app_ref" ]]; then
    echo "::error::checked-out HEAD $actual_sha does not match expected immutable SHA $app_ref" >&2
    rm -rf "$dest"
    exit 1
  fi

  [[ -f "$dest/desktop/package.json" ]] || { echo "::error::missing desktop/package.json at commit $app_ref" >&2; rm -rf "$dest"; exit 1; }
  dec=$(jq -r .version "$dest/desktop/package.json")
  if [[ "$dec" != "$version" ]]; then
    echo "::error::desktop/package.json declares $dec, expected $version (commit $app_ref)" >&2
    rm -rf "$dest"
    exit 1
  fi
  echo "verified hanzo-inc/app@$actual_sha matches desktop version $version"
}

cmd_digest() {
  [[ "$#" -eq 2 ]] || { echo "usage: release.sh digest <dir> <out_file>" >&2; exit 1; }
  local dir=$1 out_file=$2 tmp f name hash count=0
  [[ -d "$dir" ]] || { echo "::error::digest directory not found: $dir" >&2; exit 1; }

  tmp=$(mktemp)
  trap 'rm -f "${tmp:-}"' RETURN

  while IFS= read -r f; do
    name=$(basename "$f")
    case "$name" in
      SHA256SUMS|SHA256SUMS.*) continue ;;
    esac
    hash=$(sha256_file "$f")
    printf '%s  %s\n' "$hash" "$name" >> "$tmp"
    count=$((count + 1))
  done < <(find "$dir" -maxdepth 1 -type f | LC_ALL=C sort)

  [[ "$count" -gt 0 ]] || { echo "::error::no files found to hash in $dir" >&2; exit 1; }
  mkdir -p "$(dirname "$out_file")"
  LC_ALL=C sort -k2 "$tmp" > "$out_file"
  echo "wrote $count SHA-256 digests to $out_file"
}

cmd_verify_digests() {
  [[ "$#" -eq 2 ]] || { echo "usage: release.sh verify-digests <dir> <sums_file>" >&2; exit 1; }
  local dir=$1 sums_file=$2 line expected name actual count=0
  [[ -d "$dir" ]] || { echo "::error::artifact directory not found: $dir" >&2; exit 1; }
  [[ -f "$sums_file" && -s "$sums_file" ]] || { echo "::error::missing or empty digest manifest: $sums_file" >&2; exit 1; }

  local seen_list
  seen_list=$(mktemp)
  trap 'rm -f "${seen_list:-}"' RETURN

  while IFS= read -r line; do
    [[ -n "$line" ]] || continue
    if ! [[ "$line" =~ ^([0-9a-f]{64})[[:space:]][[:space:]]([^/]+)$ ]]; then
      echo "::error::malformed digest line in $sums_file: $line" >&2
      exit 1
    fi
    expected="${BASH_REMATCH[1]}"
    name="${BASH_REMATCH[2]}"
    [[ -f "$dir/$name" ]] || { echo "::error::manifest lists missing file $dir/$name" >&2; exit 1; }
    actual=$(sha256_file "$dir/$name")
    if [[ "$actual" != "$expected" ]]; then
      echo "::error::SHA-256 mismatch for $name (expected $expected, got $actual)" >&2
      exit 1
    fi
    printf '%s\n' "$name" >> "$seen_list"
    count=$((count + 1))
  done < "$sums_file"

  [[ "$count" -gt 0 ]] || { echo "::error::digest manifest $sums_file contained zero entries" >&2; exit 1; }

  # Reject any unhashed files smuggled into the artifact directory.
  local f fname
  while IFS= read -r f; do
    fname=$(basename "$f")
    case "$fname" in
      SHA256SUMS|SHA256SUMS.*) continue ;;
    esac
    if ! grep -qxF "$fname" "$seen_list"; then
      echo "::error::unhashed file present in $dir: $fname" >&2
      exit 1
    fi
  done < <(find "$dir" -maxdepth 1 -type f | LC_ALL=C sort)

  echo "verified $count SHA-256 digests in $dir"
}

cmd_verify_staging() {
  [[ "$#" -eq 4 ]] || { echo "usage: release.sh verify-staging <version> <app_sha> <artifacts_dir> <staging_dir>" >&2; exit 1; }
  local v=$1 app_ref=$2 artifacts_dir=$3 staging_dir=$4
  assert_no_signing_or_kms_creds "verify-staging"

  v="${v#v}"
  validate_semver "$v"
  validate_immutable_sha "$app_ref"
  [[ -d "$artifacts_dir" ]] || { echo "::error::artifacts directory not found: $artifacts_dir" >&2; exit 1; }

  rm -rf "$staging_dir"
  mkdir -p "$staging_dir"

  local required_signed_dirs=(
    "signed-macos-aarch64"
    "signed-macos-x64"
    "signed-macos-universal"
    "signed-linux"
    "signed-windows"
  )

  local sub subdir pubkey_ref="" f name
  for sub in "${required_signed_dirs[@]}"; do
    subdir="$artifacts_dir/$sub"
    [[ -d "$subdir" ]] || { echo "::error::missing required signed artifact directory: $sub" >&2; exit 1; }
    cmd_verify_digests "$subdir" "$subdir/SHA256SUMS.signed"
    [[ -f "$subdir/updater.pubkey" && -s "$subdir/updater.pubkey" ]] \
      || { echo "::error::missing updater.pubkey in $sub" >&2; exit 1; }
    if [[ -z "$pubkey_ref" ]]; then
      pubkey_ref="$subdir/updater.pubkey"
    else
      cmp -s "$pubkey_ref" "$subdir/updater.pubkey" \
        || { echo "::error::updater.pubkey mismatch between signing artifacts ($sub)" >&2; exit 1; }
    fi
    while IFS= read -r f; do
      name=$(basename "$f")
      case "$name" in
        SHA256SUMS|SHA256SUMS.*|updater.pubkey) continue ;;
      esac
      if [[ -e "$staging_dir/$name" ]]; then
        echo "::error::duplicate release asset name across signing artifacts: $name" >&2
        exit 1
      fi
      cp "$f" "$staging_dir/$name"
    done < <(find "$subdir" -maxdepth 1 -type f | LC_ALL=C sort)
  done

  # Optional unsigned Windows Store MSIX artifact (verified against SHA256SUMS.unsigned).
  if [[ -d "$artifacts_dir/unsigned-windows-store" ]]; then
    subdir="$artifacts_dir/unsigned-windows-store"
    cmd_verify_digests "$subdir" "$subdir/SHA256SUMS.unsigned"
    while IFS= read -r f; do
      name=$(basename "$f")
      case "$name" in
        SHA256SUMS|SHA256SUMS.*) continue ;;
      esac
      if [[ -e "$staging_dir/$name" ]]; then
        echo "::error::duplicate release asset name from windows-store: $name" >&2
        exit 1
      fi
      cp "$f" "$staging_dir/$name"
    done < <(find "$subdir" -maxdepth 1 -type f | LC_ALL=C sort)
  fi

  # Verify all required release assets are present.
  local missing=0 n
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
    "Hanzo_Desktop_${v}_x64-portable.zip"
  do
    if [[ ! -f "$staging_dir/$n" ]]; then
      echo "::error::missing required verified asset in staging: $n" >&2
      missing=1
    fi
  done
  [[ "$missing" -eq 0 ]] || exit 1

  # Cryptographically verify every .sig file against the verified updater public key.
  local signed_bundles=()
  while IFS= read -r f; do
    case "$f" in
      *.sig) continue ;;
    esac
    if [[ -f "${f}.sig" ]]; then
      signed_bundles+=("$f")
    fi
  done < <(find "$staging_dir" -maxdepth 1 -type f | LC_ALL=C sort)

  [[ "${#signed_bundles[@]}" -ge 4 ]] \
    || { echo "::error::expected at least 4 signed updater bundles, found ${#signed_bundles[@]}" >&2; exit 1; }

  bash "$script_dir/updater-sign.sh" verify "$pubkey_ref" "${signed_bundles[@]}"
  echo "verified all release digests and ${#signed_bundles[@]} updater signatures for v${v} (commit $app_ref)"
}

cmd_publish() {
  [[ "$#" -eq 5 ]] || { echo "usage: release.sh publish <tag> <version> <prerelease> <app_sha> <artifacts_dir>" >&2; exit 1; }
  local tag=$1 v=$2 pre=$3 app_ref=$4 artifacts_dir=$5
  assert_no_signing_or_kms_creds "publish"

  v="${v#v}"
  validate_semver "$v"
  validate_immutable_sha "$app_ref"
  [[ "$tag" == "v${v}" ]] || { echo "::error::tag $tag does not match version $v" >&2; exit 1; }
  : "${GITHUB_TOKEN:?GITHUB_TOKEN is required to publish GitHub Release}"

  local work staging
  work=$(mktemp -d)
  trap 'rm -rf "${work:-}"' EXIT
  staging="$work/staging"

  # 1. Verify EVERY artifact hash and EVERY minisign signature BEFORE calling GitHub Releases API.
  cmd_verify_staging "$v" "$app_ref" "$artifacts_dir" "$staging"

  # 2. Find or create the draft GitHub Release (publish is the sole job with contents: write).
  local rid="" page=1 out
  while :; do
    out=$(api "$api_base/releases?per_page=100&page=$page")
    rid=$(jq -r --arg t "$tag" '[.[] | select(.tag_name == $t)][0].id // empty' <<<"$out")
    [[ -z "$rid" ]] || break
    [[ "$(jq length <<<"$out")" -eq 100 ]] || break
    page=$((page + 1))
  done

  if [[ -z "$rid" ]]; then
    rid=$(api -X POST "$api_base/releases" -H 'Content-Type: application/json' -d "$(jq -nc \
      --arg t "$tag" \
      --arg n "Hanzo Desktop $tag" \
      --arg b "Source commit: \`$app_ref\`" \
      --argjson pre "$pre" \
      '{tag_name: $t, name: $n, body: $b, draft: true, prerelease: $pre, target_commitish: "main", generate_release_notes: true}')" | jq -r .id)
  fi

  # 3. Upload all verified release assets.
  local f
  while IFS= read -r f; do
    asset_put "$rid" "$f"
  done < <(find "$staging" -maxdepth 1 -type f | LC_ALL=C sort)

  # 4. Compute atomic SHA256SUMS + latest.json from verified staged assets.
  cmd_digest "$staging" "$work/SHA256SUMS"

  local base platforms bundle keys s key
  base="https://github.com/${GITHUB_REPOSITORY:-hanzoai/desktop}/releases/download/${tag}"
  platforms='{}'
  while read -r bundle keys; do
    [[ -f "$staging/$bundle" && -f "$staging/$bundle.sig" ]] || continue
    s=$(tr -d '\n' < "$staging/$bundle.sig")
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
    --argjson p "$platforms" '{version: $v, notes: $n, pub_date: $d, platforms: $p}' > "$work/latest.json"

  asset_put "$rid" "$work/SHA256SUMS"
  asset_put "$rid" "$work/latest.json"
  echo "latest.json platforms: $(jq -r '.platforms | keys | join(", ")' "$work/latest.json")"

  local latest="true"
  [[ "$pre" == "false" ]] || latest="false"
  api -X PATCH "$api_base/releases/$rid" -H 'Content-Type: application/json' \
    -d "$(jq -nc --argjson pre "$pre" --arg l "$latest" '{draft: false, prerelease: $pre, make_latest: $l}')" >/dev/null
  echo "published $tag (commit $app_ref)"
}

cmd=${1:-}; shift || true
case "$cmd" in
  meta) cmd_meta "$@" ;;
  fetch) cmd_fetch "$@" ;;
  digest) cmd_digest "$@" ;;
  verify-digests) cmd_verify_digests "$@" ;;
  verify-staging) cmd_verify_staging "$@" ;;
  publish) cmd_publish "$@" ;;
  *) echo "usage: release.sh <meta|fetch|digest|verify-digests|verify-staging|publish> ..." >&2; exit 1 ;;
esac

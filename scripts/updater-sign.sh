#!/usr/bin/env bash
# Isolated post-build Tauri updater (minisign) signing and verification helper.
#
#   updater-sign.sh extract-pubkey <src-tauri-dir> <out-file>
#   updater-sign.sh sign <pubkey-file> <artifact>...
#   updater-sign.sh verify <pubkey-file> <artifact>...
#
# Security guarantees:
# - `sign` runs strictly post-build against immutable artifacts (zero npm/pnpm/cargo).
# - `sign` authenticates to Hanzo KMS exclusively via the scoped
#   `hanzo-desktop-update` principal (KMS_UPDATE_CLIENT_ID / KMS_UPDATE_CLIENT_SECRET).
# - Ambient TAURI_SIGNING_* env vars / GitHub Actions secrets fallback are forbidden.
# - `verify` requires zero signing credentials and fails closed if any are present.
set -euo pipefail

fail() {
  printf 'updater-sign: %s\n' "$*" >&2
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
    printf 'updater-sign: kms login attempt %d/6 returned HTTP %s\n' "$attempt" "$code" >&2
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
    printf 'updater-sign: kms secret %s attempt %d/6 returned HTTP %s\n' "$path" "$attempt" "$code" >&2
    [[ "$attempt" -lt 6 ]] && _backoff_sleep "$attempt"
  done
  return 1
}

decode_minisign_text() {
  local raw=$1 out_file=$2
  python3 - "$raw" "$out_file" <<'PY'
import base64, sys
from pathlib import Path

raw, out_path = sys.argv[1].strip(), Path(sys.argv[2])
if raw.startswith("untrusted comment:"):
    text = raw
else:
    decoded = base64.b64decode(raw).decode("utf-8").strip()
    if not decoded.startswith("untrusted comment:"):
        raise SystemExit("decoded minisign material missing 'untrusted comment:' header")
    text = decoded
out_path.write_text(text + "\n", encoding="utf-8")
PY
}

is_minisign_key_encrypted() {
  local key_file=$1
  python3 - "$key_file" <<'PY'
import base64, sys
from pathlib import Path

lines = [ln.strip() for ln in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines() if ln.strip()]
if len(lines) < 2:
    raise SystemExit("invalid minisign secret key format")
blob = base64.b64decode(lines[1])
if len(blob) < 4:
    raise SystemExit("truncated minisign secret key")
kdf_alg = blob[2:4]
print("encrypted" if kdf_alg == b"Sc" else "unencrypted")
PY
}

verify_one() {
  local pub_file=$1 artifact=$2 work_dir=$3
  local sig_file="${artifact}.sig"
  [[ -f "$artifact" ]] || fail "missing artifact to verify: $artifact"
  [[ -f "$sig_file" && -s "$sig_file" ]] || fail "missing signature file: $sig_file"

  local decoded_sig="$work_dir/check.minisig"
  python3 - "$sig_file" "$decoded_sig" <<'PY'
import base64, sys
from pathlib import Path

sig_text = Path(sys.argv[1]).read_text(encoding="utf-8").strip()
if sig_text.startswith("untrusted comment:"):
    raw = sig_text
else:
    raw = base64.b64decode(sig_text).decode("utf-8").strip()
if not raw.startswith("untrusted comment:"):
    raise SystemExit("invalid minisign signature payload")
Path(sys.argv[2]).write_text(raw + "\n", encoding="utf-8")
PY

  if command -v minisign >/dev/null 2>&1; then
    minisign -Vm "$artifact" -p "$pub_file" -x "$decoded_sig" >/dev/null \
      || fail "minisign signature verification failed for $(basename "$artifact")"
  else
    python3 - "$pub_file" "$decoded_sig" "$artifact" <<'PY'
import base64, hashlib, sys
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

pub_lines = [l.strip() for l in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines() if l.strip()]
sig_lines = [l.strip() for l in Path(sys.argv[2]).read_text(encoding="utf-8").splitlines() if l.strip()]
if len(pub_lines) < 2 or len(sig_lines) < 4:
    raise SystemExit("malformed minisign pubkey or signature")

pub_blob = base64.b64decode(pub_lines[1])
if len(pub_blob) != 42 or pub_blob[:2] != b"Ed":
    raise SystemExit("invalid minisign public key blob")
pub_key_id = pub_blob[2:10]
pub_key = Ed25519PublicKey.from_public_bytes(pub_blob[10:42])

sig_blob = base64.b64decode(sig_lines[1])
if len(sig_blob) != 74:
    raise SystemExit("invalid minisign signature blob")
sig_alg = sig_blob[:2]
sig_key_id = sig_blob[2:10]
sig_bytes = sig_blob[10:74]
if sig_key_id != pub_key_id:
    raise SystemExit("minisign signature key ID mismatch")

if not sig_lines[2].startswith("trusted comment: "):
    raise SystemExit("missing trusted comment in minisign signature")
trusted_comment = sig_lines[2][len("trusted comment: "):].encode("utf-8")
global_sig = base64.b64decode(sig_lines[3])
if len(global_sig) != 64:
    raise SystemExit("invalid minisign global signature length")

artifact_path = Path(sys.argv[3])
if sig_alg == b"ED":
    h = hashlib.blake2b(digest_size=64)
    with artifact_path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    msg = h.digest()
elif sig_alg == b"Ed":
    msg = artifact_path.read_bytes()
else:
    raise SystemExit(f"unsupported minisign signature algorithm: {sig_alg!r}")

pub_key.verify(sig_bytes, msg)
pub_key.verify(global_sig, sig_bytes + trusted_comment)
PY
  fi
  printf 'updater-sign: verified %s\n' "$(basename "$artifact")"
}

cmd_extract_pubkey() {
  [[ "$#" -eq 2 ]] || fail "usage: updater-sign.sh extract-pubkey <src-tauri-dir> <out-file>"
  local src_tauri=$1 out_file=$2 pubkey=""
  for cfg in "$src_tauri/tauri.release.conf.json" "$src_tauri/tauri.conf.json"; do
    if [[ -f "$cfg" ]]; then
      pubkey=$(jq -r '.plugins.updater.pubkey // .tauri.updater.pubkey // empty' "$cfg")
      [[ -z "$pubkey" ]] || break
    fi
  done
  [[ -n "$pubkey" ]] || fail "unable to locate non-empty updater pubkey in $src_tauri"
  mkdir -p "$(dirname "$out_file")"
  printf '%s\n' "$pubkey" > "$out_file"
}

cmd_sign() {
  [[ "$#" -ge 2 ]] || fail "usage: updater-sign.sh sign <pubkey-file> <artifact>..."
  local pubkey_input=$1
  shift
  [[ -f "$pubkey_input" && -s "$pubkey_input" ]] || fail "missing updater pubkey file: $pubkey_input"

  # Reject ambient GitHub secrets fallback for production updater signing.
  for forbidden in TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD KMS_CLIENT_SECRET; do
    if [[ -n "${!forbidden:-}" ]]; then
      fail "ambient $forbidden is forbidden; updater signing must authenticate exclusively via scoped KMS principal (${KMS_UPDATE_PRINCIPAL:-hanzo-desktop-update})"
    fi
  done

  local endpoint="${KMS_ENDPOINT:-https://kms.hanzo.ai}"
  local principal="${KMS_UPDATE_PRINCIPAL:-hanzo-desktop-update}"
  local client_id="${KMS_UPDATE_CLIENT_ID:-}"
  local client_secret="${KMS_UPDATE_CLIENT_SECRET:-}"
  [[ -n "$client_id" && -n "$client_secret" ]] \
    || fail "missing scoped KMS credentials for principal '$principal' (configure KMS_UPDATE_CLIENT_ID and KMS_UPDATE_CLIENT_SECRET; GitHub secrets fallback is forbidden)"

  command -v minisign >/dev/null 2>&1 || fail "minisign CLI is required for isolated post-build updater signing"

  local work_dir
  work_dir=$(mktemp -d "${RUNNER_TEMP:-/tmp}/hanzo-updater-sign.XXXXXX")
  chmod 700 "$work_dir"
  trap 'rm -rf "${work_dir:-}"' EXIT

  local pub_file="$work_dir/updater.pub"
  decode_minisign_text "$(cat "$pubkey_input")" "$pub_file"

  local kms_tok priv_key priv_pass
  kms_tok=$(kms_login "$endpoint" "$client_id" "$client_secret") \
    || fail "KMS login failed for principal '$principal'"
  mask_secret "$kms_tok"

  priv_key=$(kms_read_secret "$endpoint" "$kms_tok" "desktop/TAURI_SIGNING_PRIVATE_KEY") \
    || fail "missing desktop/TAURI_SIGNING_PRIVATE_KEY in KMS for principal '$principal'"
  mask_secret "$priv_key"

  priv_pass=$(kms_read_secret "$endpoint" "$kms_tok" "desktop/TAURI_SIGNING_PRIVATE_KEY_PASSWORD" || true)
  mask_secret "$priv_pass"

  local key_file="$work_dir/minisign.key"
  (umask 077; decode_minisign_text "$priv_key" "$key_file")
  unset priv_key kms_tok

  local key_mode
  key_mode=$(is_minisign_key_encrypted "$key_file")
  if [[ "$key_mode" == "encrypted" && -z "$priv_pass" ]]; then
    fail "encrypted minisign key requires desktop/TAURI_SIGNING_PRIVATE_KEY_PASSWORD in KMS"
  fi

  local artifact minisig_out
  for artifact in "$@"; do
    [[ -f "$artifact" ]] || fail "missing artifact to sign: $artifact"
    minisig_out="$work_dir/out.minisig"
    rm -f "$minisig_out"
    if [[ "$key_mode" == "encrypted" ]]; then
      printf '%s\n' "$priv_pass" | minisign -Sm "$artifact" -s "$key_file" -x "$minisig_out" >/dev/null
    else
      minisign -Sm "$artifact" -s "$key_file" -x "$minisig_out" >/dev/null
    fi
    python3 - "$minisig_out" "${artifact}.sig" <<'PY'
import base64, sys
from pathlib import Path

raw = Path(sys.argv[1]).read_bytes()
Path(sys.argv[2]).write_text(base64.b64encode(raw).decode("ascii") + "\n", encoding="utf-8")
PY
    verify_one "$pub_file" "$artifact" "$work_dir"
  done
  unset priv_pass
}

cmd_verify() {
  [[ "$#" -ge 2 ]] || fail "usage: updater-sign.sh verify <pubkey-file> <artifact>..."
  local pubkey_input=$1
  shift
  [[ -f "$pubkey_input" && -s "$pubkey_input" ]] || fail "missing updater pubkey file: $pubkey_input"

  # Verification must execute with zero signing credentials in the environment.
  for forbidden in \
    TAURI_SIGNING_PRIVATE_KEY \
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD \
    KMS_CLIENT_SECRET \
    KMS_SIGN_CLIENT_SECRET \
    KMS_NOTARY_CLIENT_SECRET \
    KMS_UPDATE_CLIENT_SECRET
  do
    if [[ -n "${!forbidden:-}" ]]; then
      fail "signing credential $forbidden must not be present during verification"
    fi
  done

  local work_dir
  work_dir=$(mktemp -d "${RUNNER_TEMP:-/tmp}/hanzo-updater-verify.XXXXXX")
  chmod 700 "$work_dir"
  trap 'rm -rf "${work_dir:-}"' EXIT

  local pub_file="$work_dir/updater.pub"
  decode_minisign_text "$(cat "$pubkey_input")" "$pub_file"

  local artifact
  for artifact in "$@"; do
    verify_one "$pub_file" "$artifact" "$work_dir"
  done
}

action=${1:-}
shift || true
case "$action" in
  extract-pubkey) cmd_extract_pubkey "$@" ;;
  sign) cmd_sign "$@" ;;
  verify) cmd_verify "$@" ;;
  *) fail "usage: updater-sign.sh <extract-pubkey|sign|verify> ..." ;;
esac

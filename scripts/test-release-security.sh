#!/usr/bin/env bash
# Phase 1 Release Security Hardening policy & functional test suite.
#
# Verifies:
#   1. Shell syntax (`bash -n`) across all release & security scripts.
#   2. Static YAML policy audit on `.github/workflows/release.yml`:
#      - Top-level permissions == {contents: read}, zero top-level KMS/signing secrets
#      - 0 build jobs have contents: write or KMS/Apple/Tauri signing credentials
#      - 0 sign jobs run pnpm/npm/cargo/vite/tauri build or hold contents: write
#      - 0 occurrences of broad KMS_CLIENT_SECRET or raw APPLE_*/TAURI_SIGNING_* GitHub secrets
#      - `publish` is the sole job with contents: write and holds 0 signing/KMS creds
#   3. Immutable 40-char source SHA enforcement in `scripts/release.sh` (meta + fetch).
#   4. Digest, staging, pubkey-consistency, and cryptographic minisign verification
#      in `scripts/release.sh` and `scripts/updater-sign.sh`.
#   5. Post-build isolation & ephemeral cleanup guarantees in `scripts/macos-apple-signing.sh`.
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
workflow="$repo_root/.github/workflows/release.yml"
release_sh="$repo_root/scripts/release.sh"
macos_sign_sh="$repo_root/scripts/macos-apple-signing.sh"
updater_sign_sh="$repo_root/scripts/updater-sign.sh"

fail() {
  printf 'test-release-security: FAIL: %s\n' "$*" >&2
  exit 1
}

# 1. Shell syntax checks across all release scripts
for script in \
  "$repo_root/scripts/release.sh" \
  "$repo_root/scripts/macos-apple-signing.sh" \
  "$repo_root/scripts/updater-sign.sh" \
  "$repo_root/scripts/linux-hanzod.sh" \
  "$repo_root/scripts/linux-verify.sh" \
  "$repo_root/scripts/macos-hanzod.sh" \
  "$repo_root/scripts/windows-msix-manifest.sh" \
  "$repo_root/scripts/test-macos-release-signing.sh" \
  "$repo_root/scripts/test-linux-release.sh" \
  "$repo_root/scripts/test-windows-msix-manifest.sh" \
  "$repo_root/scripts/test-release-security.sh"
do
  bash -n "$script" || fail "bash -n failed on $script"
done
echo "[1/5] bash -n passed on all release scripts"

# 2. YAML parse + static release security policy checks on .github/workflows/release.yml
python3 - "$workflow" <<'PY'
import re, sys, yaml
from pathlib import Path

wf_path = Path(sys.argv[1])
raw = wf_path.read_text(encoding="utf-8")
doc = yaml.safe_load(raw)
assert isinstance(doc, dict), "release.yml did not parse as a YAML mapping"

# Top-level permissions must be read-only.
top_perms = doc.get("permissions")
assert top_perms == {"contents": "read"}, f"top-level permissions must be {{contents: read}}, got {top_perms!r}"

# Top-level env must contain zero KMS, Apple, Tauri, or GitHub token secrets.
top_env = doc.get("env") or {}
forbidden_top_env = (
    "KMS_CLIENT_ID",
    "KMS_CLIENT_SECRET",
    "GITHUB_TOKEN",
    "APPLE_CERTIFICATE",
    "APPLE_CERTIFICATE_PASSWORD",
    "APPLE_API_ISSUER",
    "APPLE_API_KEY",
    "APPLE_API_PRIVATE_KEY",
    "TAURI_SIGNING_PRIVATE_KEY",
    "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
)
for key in top_env:
    assert key not in forbidden_top_env and not re.search(r"(SECRET|TOKEN|PRIVATE_KEY|PASSWORD)", key), \
        f"forbidden secret/token in top-level env: {key}"

# app_ref input must be required and must NOT default to a mutable ref like 'main'.
# Note: YAML 1.1 parses bare `on` as boolean True.
on_block = doc.get("on") if "on" in doc else doc.get(True)
assert isinstance(on_block, dict), "missing workflow triggers"
inputs = on_block["workflow_dispatch"]["inputs"]
app_ref_input = inputs["app_ref"]
assert app_ref_input.get("required") is True, "app_ref input must be required"
assert "default" not in app_ref_input, f"app_ref must not have a mutable default (got {app_ref_input.get('default')!r})"

# Entire workflow must NEVER reference legacy broad KMS_CLIENT_SECRET or raw APPLE_*/TAURI_SIGNING_* GitHub secrets.
for forbidden_secret_pat in (
    r"secrets\.KMS_CLIENT_SECRET\b",
    r"secrets\.KMS_CLIENT_ID\b",
    r"secrets\.APPLE_[A-Z0-9_]+\b",
    r"secrets\.TAURI_SIGNING_[A-Z0-9_]+\b",
):
    assert not re.search(forbidden_secret_pat, raw), \
        f"release.yml must not reference forbidden secret pattern {forbidden_secret_pat}"

jobs = doc.get("jobs") or {}
build_jobs = ["meta", "build-macos", "build-linux", "build-windows", "build-windows-store"]
sign_jobs = ["sign-macos", "sign-linux", "sign-windows"]
publish_jobs = ["publish"]

expected_jobs = set(build_jobs + sign_jobs + publish_jobs)
assert set(jobs.keys()) == expected_jobs, f"unexpected job set: {sorted(jobs.keys())}"

def job_blob(job_dict):
    return yaml.safe_dump(job_dict, sort_keys=False)

# Build jobs: contents: read ONLY, zero KMS/Apple/Tauri signing credentials, zero release writes.
write_perm_jobs = []
for jname, jdef in jobs.items():
    perms = jdef.get("permissions") or top_perms
    if perms.get("contents") == "write":
        write_perm_jobs.append(jname)

assert write_perm_jobs == ["publish"], f"only 'publish' may hold contents: write, found {write_perm_jobs!r}"

forbidden_build_tokens = (
    "KMS_CLIENT_ID",
    "KMS_CLIENT_SECRET",
    "KMS_SIGN_CLIENT",
    "KMS_NOTARY_CLIENT",
    "KMS_UPDATE_CLIENT",
    "KMS_DESKTOP_",
    "APPLE_CERTIFICATE",
    "APPLE_API_ISSUER",
    "APPLE_API_KEY",
    "APPLE_API_PRIVATE_KEY",
    "TAURI_SIGNING_",
    "scripts/release.sh upload",
    "scripts/release.sh publish",
    "kms.sh",
    "scripts/release/signing.sh",
    "macos-apple-signing.sh",
    "updater-sign.sh sign",
)

for jname in build_jobs:
    jdef = jobs[jname]
    perms = jdef.get("permissions")
    assert perms == {"contents": "read"}, f"build job {jname} must have permissions {{contents: read}}, got {perms!r}"
    blob = job_blob(jdef)
    for tok in forbidden_build_tokens:
        assert tok not in blob, f"build job {jname} contains forbidden token {tok!r}"
    if jname != "meta":
        assert "SHA256SUMS.unsigned" in blob, f"build job {jname} must emit SHA256SUMS.unsigned"
        assert "actions/upload-artifact@v4" in blob, f"build job {jname} must upload immutable unsigned artifact"

# Sign jobs: contents: read ONLY, zero build commands, verify SHA256SUMS.unsigned, scoped KMS principals only.
forbidden_sign_cmds = (
    r"\bpnpm\b",
    r"\bnpm\b",
    r"\bcargo\b",
    r"\bvite\b",
    r"\btauri\s+build\b",
    r"app-src",
    r"scripts/release\.sh\s+fetch",
    r"scripts/release\.sh\s+upload",
    r"scripts/release\.sh\s+publish",
)
for jname in sign_jobs:
    jdef = jobs[jname]
    perms = jdef.get("permissions")
    assert perms == {"contents": "read"}, f"sign job {jname} must have permissions {{contents: read}}, got {perms!r}"
    blob = job_blob(jdef)
    for pat in forbidden_sign_cmds:
        assert not re.search(pat, blob), f"sign job {jname} must not run build/fetch/upload command matching {pat}"
    assert "scripts/release.sh verify-digests" in blob, f"sign job {jname} must verify SHA256SUMS.unsigned"
    assert "SHA256SUMS.signed" in blob, f"sign job {jname} must emit SHA256SUMS.signed"
    assert "actions/download-artifact@v4" in blob, f"sign job {jname} must consume immutable artifacts"
    assert "actions/upload-artifact@v4" in blob, f"sign job {jname} must emit signed artifacts"
    assert "KMS_DESKTOP_" in blob, f"sign job {jname} must authenticate via scoped KMS_DESKTOP_* principal"

# Verify dedicated signing principal defaults are wired.
assert "hanzo-desktop-sign" in raw, "missing hanzo-desktop-sign principal"
assert "hanzo-desktop-notary" in raw, "missing hanzo-desktop-notary principal"
assert "hanzo-desktop-update" in raw, "missing hanzo-desktop-update principal"

# Publish job: contents: write ONLY, zero signing/KMS credentials, depends on sign-* jobs.
pub = jobs["publish"]
assert pub.get("permissions") == {"contents": "write"}, f"publish must have exact permissions {{contents: write}}, got {pub.get('permissions')!r}"
pub_needs = set(pub.get("needs") or [])
for req in ("meta", "sign-macos", "sign-linux", "sign-windows"):
    assert req in pub_needs, f"publish must depend on {req}"
pub_blob = job_blob(pub)
for tok in ("KMS_", "APPLE_", "TAURI_SIGNING_", "macos-apple-signing.sh", "updater-sign.sh sign"):
    assert tok not in pub_blob, f"publish job must not contain signing/KMS credential or signer call: {tok!r}"
assert "scripts/release.sh publish" in pub_blob, "publish job must invoke scripts/release.sh publish"

print("[2/5] release.yml YAML parse & stage-isolation policy audit passed")
PY

# 3. Immutable source SHA enforcement in scripts/release.sh (meta & fetch)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Create a local bare git repo with a valid desktop/package.json to test fetch end-to-end.
git init -q "$tmp/src-work"
git -C "$tmp/src-work" config user.name "Test"
git -C "$tmp/src-work" config user.email "test@hanzo.ai"
mkdir -p "$tmp/src-work/desktop"
printf '{"name":"hanzo-desktop","version":"1.2.10"}\n' > "$tmp/src-work/desktop/package.json"
git -C "$tmp/src-work" add desktop/package.json
git -C "$tmp/src-work" commit -q -m "release 1.2.10"
git -C "$tmp/src-work" branch -M main
git -C "$tmp/src-work" tag v1.2.10
valid_sha=$(git -C "$tmp/src-work" rev-parse HEAD)
short_sha=$(git -C "$tmp/src-work" rev-parse --short HEAD)
upper_sha=$(printf '%s' "$valid_sha" | tr 'a-f' 'A-F')

git clone -q --bare "$tmp/src-work" "$tmp/origin.git"
git -C "$tmp/origin.git" config uploadpack.allowAnySHA1InWant true

# Reject mutable refs in both `meta` and `fetch`.
for bad_ref in main v1.2.10 desktop-v1.2.10 HEAD refs/heads/main "$short_sha" "$upper_sha" "${valid_sha%?}" "${valid_sha}a" ""; do
  if GITHUB_OUTPUT="$tmp/out.env" bash "$release_sh" meta "1.2.10" "$bad_ref" >/dev/null 2>&1; then
    fail "release.sh meta accepted mutable/invalid ref: '$bad_ref'"
  fi
  if SOURCE_REPO_URL="file://$tmp/origin.git" bash "$release_sh" fetch "$bad_ref" "1.2.10" "$tmp/dest-bad" >/dev/null 2>&1; then
    fail "release.sh fetch accepted mutable/invalid ref: '$bad_ref'"
  fi
done

# Accept valid 40-char immutable SHA in `meta`.
: > "$tmp/meta.out"
GITHUB_OUTPUT="$tmp/meta.out" bash "$release_sh" meta "1.2.10" "$valid_sha" >/dev/null
grep -qxF "tag=v1.2.10" "$tmp/meta.out" || fail "meta missing tag output"
grep -qxF "version=1.2.10" "$tmp/meta.out" || fail "meta missing version output"
grep -qxF "prerelease=false" "$tmp/meta.out" || fail "meta missing prerelease output"
grep -qxF "app_ref=$valid_sha" "$tmp/meta.out" || fail "meta missing app_ref output"

# Accept valid 40-char immutable SHA in `fetch` and verify HEAD + version.
SOURCE_REPO_URL="file://$tmp/origin.git" bash "$release_sh" fetch "$valid_sha" "1.2.10" "$tmp/dest-ok" >/dev/null
got_sha=$(git -C "$tmp/dest-ok" rev-parse HEAD)
[[ "$got_sha" == "$valid_sha" ]] || fail "fetch HEAD $got_sha != $valid_sha"

# Reject version mismatch even with valid immutable SHA.
if SOURCE_REPO_URL="file://$tmp/origin.git" bash "$release_sh" fetch "$valid_sha" "9.9.9" "$tmp/dest-mismatch" >/dev/null 2>&1; then
  fail "release.sh fetch accepted version mismatch"
fi
[[ ! -d "$tmp/dest-mismatch" ]] || fail "fetch did not clean up dest on version mismatch"

# Reject KMS/signing credentials leaked into `fetch`.
if KMS_CLIENT_SECRET="leaked" SOURCE_REPO_URL="file://$tmp/origin.git" bash "$release_sh" fetch "$valid_sha" "1.2.10" "$tmp/dest-kms" >/dev/null 2>&1; then
  fail "release.sh fetch allowed KMS_CLIENT_SECRET in build environment"
fi
echo "[3/5] immutable 40-char source SHA enforcement passed (meta + fetch)"

# 4. Digest verification, staging isolation, and cryptographic minisign verification
artifacts="$tmp/artifacts"
python3 - "$artifacts" <<'PY'
import base64, hashlib, os, sys
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

root = Path(sys.argv[1])
priv = Ed25519PrivateKey.generate()
pub = priv.public_key()
pub_raw = pub.public_bytes(Encoding.Raw, PublicFormat.Raw)
key_id = b"\x01\x02\x03\x04\x05\x06\x07\x08"

pub_blob = b"Ed" + key_id + pub_raw
pub_text = "untrusted comment: minisign public key\n" + base64.b64encode(pub_blob).decode("ascii") + "\n"
pub_b64 = base64.b64encode(pub_text.encode("utf-8")).decode("ascii") + "\n"

def sign_file(path: Path):
    digest = hashlib.blake2b(path.read_bytes(), digest_size=64).digest()
    sig = priv.sign(digest)
    tc = f"timestamp:1700000000\tfile:{path.name}"
    gsig = priv.sign(sig + tc.encode("utf-8"))
    minisig = (
        "untrusted comment: signature from minisign secret key\n"
        + base64.b64encode(b"ED" + key_id + sig).decode("ascii") + "\n"
        + f"trusted comment: {tc}\n"
        + base64.b64encode(gsig).decode("ascii") + "\n"
    )
    path.with_name(path.name + ".sig").write_text(
        base64.b64encode(minisig.encode("utf-8")).decode("ascii") + "\n",
        encoding="utf-8",
    )

v = "1.2.10"
layout = {
    "signed-macos-aarch64": [f"Hanzo_Desktop_{v}_aarch64.dmg"],
    "signed-macos-x64": [f"Hanzo_Desktop_{v}_x64.dmg"],
    "signed-macos-universal": [f"Hanzo_Desktop_{v}_universal.dmg", f"Hanzo_Desktop_{v}_universal.app.tar.gz"],
    "signed-linux": [
        f"Hanzo_Desktop_{v}_amd64.AppImage",
        f"Hanzo_Desktop_{v}_arm64.AppImage",
        f"Hanzo_Desktop_{v}_amd64.deb",
        f"Hanzo_Desktop_{v}_arm64.deb",
        f"Hanzo_Desktop-{v}-1.x86_64.rpm",
        f"Hanzo_Desktop-{v}-1.aarch64.rpm",
    ],
    "signed-windows": [
        f"Hanzo_Desktop_{v}_x64-setup.exe",
        f"Hanzo_Desktop_{v}_x64-portable.zip",
    ],
}
signed_targets = {
    f"Hanzo_Desktop_{v}_universal.app.tar.gz",
    f"Hanzo_Desktop_{v}_amd64.AppImage",
    f"Hanzo_Desktop_{v}_arm64.AppImage",
    f"Hanzo_Desktop_{v}_x64-setup.exe",
}

for subdir, files in layout.items():
    d = root / subdir
    d.mkdir(parents=True, exist_ok=True)
    (d / "updater.pubkey").write_text(pub_b64, encoding="utf-8")
    for fname in files:
        p = d / fname
        p.write_bytes(f"payload:{subdir}:{fname}".encode("utf-8"))
        if fname in signed_targets:
            sign_file(p)
PY

for sub in signed-macos-aarch64 signed-macos-x64 signed-macos-universal signed-linux signed-windows; do
  bash "$release_sh" digest "$artifacts/$sub" "$artifacts/$sub/SHA256SUMS.signed" >/dev/null
done

# Valid staging passes full digest + pubkey consistency + cryptographic minisign verification.
env -i PATH="$PATH" bash "$release_sh" verify-staging "1.2.10" "$valid_sha" "$artifacts" "$tmp/staging-ok" >/dev/null

# Stage isolation: reject signing credentials present during publish/verify-staging.
if env -i PATH="$PATH" KMS_UPDATE_CLIENT_SECRET="leaked" bash "$release_sh" verify-staging "1.2.10" "$valid_sha" "$artifacts" "$tmp/staging-cred" >/dev/null 2>&1; then
  fail "verify-staging allowed KMS_UPDATE_CLIENT_SECRET in publish environment"
fi

# Reject smuggled unhashed file in artifact directory.
printf 'smuggled' > "$artifacts/signed-windows/evil.exe"
if env -i PATH="$PATH" bash "$release_sh" verify-staging "1.2.10" "$valid_sha" "$artifacts" "$tmp/staging-smuggle" >/dev/null 2>&1; then
  fail "verify-staging allowed unhashed smuggled file"
fi
rm -f "$artifacts/signed-windows/evil.exe"

# Reject tampered file (SHA-256 mismatch).
cp -r "$artifacts" "$tmp/artifacts-tamper-hash"
printf 'tampered' >> "$tmp/artifacts-tamper-hash/signed-windows/Hanzo_Desktop_1.2.10_x64-setup.exe"
if env -i PATH="$PATH" bash "$release_sh" verify-staging "1.2.10" "$valid_sha" "$tmp/artifacts-tamper-hash" "$tmp/staging-hash" >/dev/null 2>&1; then
  fail "verify-staging accepted tampered artifact (SHA-256 mismatch)"
fi

# Reject tampered file even if SHA256SUMS.signed is recomputed (minisign cryptographic mismatch).
bash "$release_sh" digest "$tmp/artifacts-tamper-hash/signed-windows" "$tmp/artifacts-tamper-hash/signed-windows/SHA256SUMS.signed" >/dev/null
if env -i PATH="$PATH" bash "$release_sh" verify-staging "1.2.10" "$valid_sha" "$tmp/artifacts-tamper-hash" "$tmp/staging-sig" >/dev/null 2>&1; then
  fail "verify-staging accepted invalid minisign signature after re-hashing"
fi

# Reject updater.pubkey mismatch across signing jobs.
cp -r "$artifacts" "$tmp/artifacts-bad-pub"
printf 'dW50cnVzdGVkIGNvbW1lbnQ6IGZha2UKUkxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx==\n' \
  > "$tmp/artifacts-bad-pub/signed-linux/updater.pubkey"
bash "$release_sh" digest "$tmp/artifacts-bad-pub/signed-linux" "$tmp/artifacts-bad-pub/signed-linux/SHA256SUMS.signed" >/dev/null
if env -i PATH="$PATH" bash "$release_sh" verify-staging "1.2.10" "$valid_sha" "$tmp/artifacts-bad-pub" "$tmp/staging-pub" >/dev/null 2>&1; then
  fail "verify-staging accepted mismatched updater.pubkey across signing jobs"
fi

# Reject ambient TAURI_SIGNING_PRIVATE_KEY fallback in updater-sign.sh sign.
if env -i PATH="$PATH" TAURI_SIGNING_PRIVATE_KEY="ambient" KMS_UPDATE_CLIENT_ID="cid" KMS_UPDATE_CLIENT_SECRET="sec" \
  bash "$updater_sign_sh" sign "$artifacts/signed-windows/updater.pubkey" "$artifacts/signed-windows/Hanzo_Desktop_1.2.10_x64-setup.exe" >/dev/null 2>&1; then
  fail "updater-sign.sh allowed ambient TAURI_SIGNING_PRIVATE_KEY fallback"
fi
echo "[4/5] digest, staging, pubkey-consistency, and cryptographic minisign checks passed"

# 5. Ephemeral cleanup & post-build isolation checks on scripts/macos-apple-signing.sh
cleanup_tmp="$tmp/macos-cleanup-check"
mkdir -p "$cleanup_tmp/Hanzo.app/Contents/MacOS"
# Spin up an ephemeral mock KMS returning HTTP 401 so login fails fast and verify zero leaked temp dirs.
python3 - "$macos_sign_sh" "$cleanup_tmp" <<'PY'
import http.server, os, subprocess, sys, threading
from pathlib import Path

script, tmp_dir = sys.argv[1], Path(sys.argv[2])

class RejectKMS(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        self.send_response(401)
        self.end_headers()
        self.wfile.write(b'{"error":"unauthorized"}')
    def log_message(self, fmt, *args):
        pass

srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), RejectKMS)
port = srv.server_address[1]
t = threading.Thread(target=srv.serve_forever, daemon=True)
t.start()
try:
    res = subprocess.run(
        ["bash", script, "sign-and-notarize", str(tmp_dir / "Hanzo.app"), str(tmp_dir / "out.dmg")],
        env={
            "PATH": os.environ["PATH"],
            "RUNNER_TEMP": str(tmp_dir),
            "KMS_ENDPOINT": f"http://127.0.0.1:{port}",
            "KMS_SIGN_CLIENT_ID": "cid",
            "KMS_SIGN_CLIENT_SECRET": "sec",
            "KMS_NOTARY_CLIENT_ID": "ncid",
            "KMS_NOTARY_CLIENT_SECRET": "nsec",
        },
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    assert res.returncode != 0, "macos-apple-signing.sh must fail closed on KMS 401"
finally:
    srv.shutdown()
    srv.server_close()

leaked = list(tmp_dir.glob("hanzo-macos-sign.*"))
assert not leaked, f"macos-apple-signing.sh leaked temp workspace(s): {leaked}"
PY
echo "[5/5] macos-apple-signing.sh post-build isolation & ephemeral cleanup verified"

echo "Phase 1 release security hardening test suite passed"

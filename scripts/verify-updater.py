#!/usr/bin/env python3
"""Verify both minisign signatures with OpenSSL 3 and the reviewed updater key."""
import base64
import hashlib
import os
import subprocess
import tempfile
from pathlib import Path


def decode(value):
    return base64.b64decode(value.strip(), validate=True)


def verify(path, key, openssl, version):
    sig_text = decode(Path(str(path) + ".sig").read_bytes()).splitlines()
    _, sig, comment, global_sig = sig_text
    sig = decode(sig)
    if not (len(key) == 42 and key[:2] == b"Ed" and len(sig) == 74 and
            sig[:10] == b"ED" + key[2:10] and comment.startswith(b"trusted comment: ") and
            comment.endswith(b"\tfile:" + path.name.encode() + b"\tversion:" + version.encode())):
        raise SystemExit("unexpected updater key, algorithm, or version")
    digest = hashlib.blake2b()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(4 << 20), b""):
            digest.update(chunk)
    with tempfile.TemporaryDirectory() as tmp:
        pub, data, signature = [Path(tmp) / n for n in ("pub", "data", "signature")]
        pub.write_bytes(bytes.fromhex("302a300506032b6570032100") + key[10:])
        for payload, value in ((digest.digest(), sig[10:]),
                               (sig[10:] + comment[len(b"trusted comment: "):], decode(global_sig))):
            data.write_bytes(payload)
            signature.write_bytes(value)
            subprocess.run([openssl, "pkeyutl", "-verify", "-pubin", "-rawin", "-inkey", pub,
                            "-keyform", "DER", "-in", data, "-sigfile", signature], check=True)


if __name__ == "__main__":
    blob = Path(__file__).with_name("release-updater.pub").read_bytes()
    key = decode(decode(blob).splitlines()[1])
    dist = Path(os.environ["RUNNER_TEMP"]) / "dist"
    paths = list(dist.glob("*.sig"))
    if len(paths) != 8:
        raise SystemExit("expected eight updater signatures")
    for path in paths:
        verify(path.with_suffix(""), key, os.environ.get("OPENSSL", "openssl"), os.environ["V"])

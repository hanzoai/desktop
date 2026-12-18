#!/usr/bin/env python3
"""A build may supply data, never a helper, file link or arbitrary path."""
import hashlib
import os
import plistlib
import re
import shutil
import sys
import tarfile
import unicodedata
from pathlib import Path

LANES = ("aarch64", "x64", "universal", "amd64", "arm64", "windows")
MACS = LANES[:3]


def check(condition, message):
    if not condition:
        raise SystemExit(message)


def names(lane, version):
    prefix = f"Hanzo_Desktop_{version}_"
    if lane in MACS:
        return {"Hanzo.app"}
    if lane in ("amd64", "arm64"):
        rpm = {"amd64": "x86_64", "arm64": "aarch64"}[lane]
        return {prefix + lane + ".AppImage", prefix + lane + ".deb",
                f"Hanzo_Desktop-{version}-1.{rpm}.rpm"}
    if lane == "windows":
        return {prefix + s for s in ("x64-setup.exe", "x64-portable.zip", "winget.zip")}
    if lane == "store":
        return {prefix + "x64.msix"}
    check(lane == "signed", "unknown lane")
    result = {prefix + arch + ".dmg" for arch in MACS}
    for platform in LANES[3:]:
        result.update(names(platform, version))
    result.add(prefix + "universal.app.tar.gz")
    result.update({f + ".sig" for f in result if not f.endswith((".zip", ".dmg"))})
    return result


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(4 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def pack(lane, version, source, dest):
    expected = names(lane, version)
    check({p.name for p in source.iterdir()} == expected, "unexpected or missing files")
    dest.mkdir(exist_ok=True)
    archive = dest / (lane + ".tar")
    with tarfile.open(archive, "x") as out:
        for name in sorted(expected):
            out.add(source / name, arcname=name)
    return sha256(archive)


def unpack(lane, version, digest, source, out):
    archive = source / (lane + ".tar")
    check(not archive.is_symlink() and archive.is_file(), "missing archive")
    check(sha256(archive) == digest, "artifact digest mismatch")
    expected = names(lane, version)
    out.mkdir(exist_ok=True)
    seen = set()
    normalized = set()
    with tarfile.open(archive, "r:") as items:
        for item in items:
            parts = item.name.split("/")
            check(parts[0] in expected and all(p not in ("", ".", "..") and
                  not any(c in p for c in "\\:\n\r") for p in parts), "unapproved path")
            name = unicodedata.normalize("NFD", item.name).casefold()
            check(name not in normalized, "duplicate archive entry")
            normalized.add(name)
            seen.add(item.name)
            mac = lane in MACS
            check(mac or (len(parts) == 1 and item.size > 0), "invalid file")
            target = out.joinpath(*parts)
            if mac and item.isdir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                check(item.isreg() and not item.issparse(), "links and devices forbidden")
                target.parent.mkdir(parents=True, exist_ok=True)
                with items.extractfile(item) as src, target.open("xb") as dst:
                    shutil.copyfileobj(src, dst, 4 << 20)
                if mac and item.mode & 0o111:
                    target.chmod(0o755)
    check(expected <= seen, "incomplete release")
    if lane in MACS:
        contents = out / "Hanzo.app/Contents"
        with (contents / "Info.plist").open("rb") as f:
            info = plistlib.load(f)
        check(info["CFBundleIdentifier"] == "ai.hanzo.desktop" and
              info["CFBundleShortVersionString"] == version and
              info["CFBundleExecutable"] == "hanzo-desktop", "wrong macOS bundle")
        check({p.name for p in (contents / "MacOS").iterdir()} ==
              {"hanzo-desktop", "hanzod"}, "unexpected macOS executables")


def receipts(lanes, values):
    values = values.split(",")
    check(len(values) == len(lanes), "incomplete artifact IDs")
    result = {}
    for lane, value in zip(lanes, values):
        check(re.fullmatch(r"[1-9][0-9]*:[0-9a-f]{64}", value), "invalid artifact ID or hash")
        result[lane] = value.split(":")
    ids = [value[0] for value in result.values()]
    check(len(ids) == len(set(ids)), "repeated artifact ID")
    return result


def main(action, *args):
    temp = Path(os.environ["RUNNER_TEMP"])
    v = os.environ["V"]
    check(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?", v), "invalid version")
    if action == "pack":
        lane, source = args
        print("sha=" + pack(lane, v, Path(source), temp / "transfer"))
        return
    lanes = LANES if args[0] == "build" else (args[0],)
    records = receipts(lanes, os.environ["RECEIPTS"])
    if action == "ids":
        print("ids=" + ",".join(value[0] for value in records.values()))
        return
    check(action == "unpack", "invalid operation")
    for lane, (_, digest) in records.items():
        out = temp / (lane if lane in MACS else "dist")
        unpack(lane, v, digest, temp / "incoming", out)


if __name__ == "__main__":
    main(*sys.argv[1:])

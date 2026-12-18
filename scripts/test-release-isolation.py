#!/usr/bin/env python3
import base64
import hashlib
import io
import json
import os
import plistlib
import re
import runpy
import subprocess
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

root = Path(__file__).resolve().parents[1]
art = runpy.run_path(str(root / "scripts/release-artifacts.py"))
credentials = runpy.run_path(str(root / "scripts/release-credentials.py"))["main"]
verify = runpy.run_path(str(root / "scripts/verify-updater.py"))["verify"]
version = "1.2.10"
sha = "ab" * 20


class Tests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.temp = Path(d.name)

    def test_ref(self):
        for valid, command in [(True, ["meta", version, sha]),
                               (False, ["meta", version + "\nbad=value", sha]),
                               (False, ["meta", version, sha + "\nref=main"]),
                               (False, ["meta", version, "v1.2.9"]),
                               (False, ["meta", version, sha[:-1]]),
                               (False, ["fetch", "main", version, str(self.temp / "app")])]:
            result = subprocess.run(["bash", str(root / "scripts/release.sh"), *command],
                                    env={"PATH": os.environ["PATH"], "GITHUB_OUTPUT": str(self.temp / "out")},
                                    capture_output=True)
            self.assertEqual(result.returncode == 0, valid)
        self.assertEqual((self.temp / "out").read_text(),
                         f"tag=v{version}\nversion={version}\nprerelease=false\napp_ref={sha}\n")

    def test_fetch_exact_commit(self):
        source = self.temp / "local"
        tree = source / "desktop/src-tauri"
        tree.mkdir(parents=True)
        public = (root / "scripts/release-updater.pub").read_text().strip()
        (tree / "tauri.conf.json").write_text(json.dumps({"plugins": {"updater": {"pubkey": public}}}))
        (tree.parent / "package.json").write_text(json.dumps({"version": version}))

        def git(*args):
            return subprocess.check_output(["git", "-C", source, "-c", "user.name=test", "-c",
                                            "user.email=test@localhost", *args], text=True).strip()

        git("init", "-q", "-b", "main")
        git("add", ".")
        git("commit", "-qm", "first")
        revision = git("rev-parse", "HEAD")
        (tree.parent / "package.json").write_text('{"version":"9.9.9"}')
        git("commit", "-qam", "move main")
        config = self.temp / "config"
        config.write_text(f'[url "{source.as_uri()}"]\n  insteadOf = https://github.com/hanzo-inc/app.git\n')
        dest = self.temp / "dest"
        env = {"PATH": os.environ["PATH"], "DESKTOP_SOURCE_READ_TOKEN": "test-only",
               "GIT_CONFIG_GLOBAL": str(config), "GIT_ALLOW_PROTOCOL": "file"}
        subprocess.run(["bash", root / "scripts/release.sh", "fetch", revision, version, dest],
                       check=True, env=env, capture_output=True)
        self.assertEqual((dest / ".git/HEAD").read_text().strip(), revision)
        self.assertNotIn("test-only", (dest / ".git/config").read_text())

    def test_jobs(self):
        folder = root / ".github/workflows"
        release = (folder / "release.yml").read_text()
        builds = release.split("\n  sign:\n", 1)[0]
        self.assertEqual(release.count("contents: write"), 1)
        self.assertIn("contents: write", release.split("  publish:\n", 1)[1])
        self.assertNotRegex(builds, "id-token|KMS_|KEY_PASSWORD|APPLE_|GITHUB_TOKEN|secrets\\.(?!DESKTOP_SOURCE_READ_TOKEN)")
        self.assertNotRegex(release, r'run:.*\$\{\{ inputs\.')
        self.assertEqual(builds.count('"createUpdaterArtifacts":false'), 4)
        for name, env in (("sign", "desktop-sign"), ("store", "desktop-publish")):
            workflow = (folder / (name + ".yml")).read_text()
            self.assertIn("environment: " + env, workflow)
            self.assertIn("github.workflow_sha == github.sha", workflow)
            self.assertIn("id-token: write", workflow)
            self.assertNotRegex(workflow, "app-src|cargo |pnpm |npm |contents: write|secrets\\.")
            for action in re.findall(r"uses: (\S+)", workflow):
                self.assertRegex(action, r"@[0-9a-f]{40}$")
        self.assertEqual(release.count('artifact-ids:'), 2)

    def test_receipts(self):
        record = "1:" + "a" * 64
        self.assertEqual(art["receipts"](["signed"], record)["signed"][0], "1")
        for receipts in ("", record, record + "," + record, record + ",2:bad"):
            with self.assertRaises(SystemExit):
                art["receipts"](["arm64", "amd64"], receipts)

    def test_roundtrip(self):
        for lane in (*art["LANES"], "signed", "store"):
            source = self.temp / ("src-" + lane)
            source.mkdir()
            for name in art["names"](lane, version):
                if lane in art["MACS"]:
                    folder = source / name / "Contents"
                    (folder / "MacOS").mkdir(parents=True)
                    for exe in ("hanzod", "hanzo-desktop"):
                        (folder / "MacOS" / exe).write_bytes(b"demo")
                    (folder / "Info.plist").write_bytes(plistlib.dumps({
                        "CFBundleExecutable": "hanzo-desktop",
                        "CFBundleIdentifier": "ai.hanzo.desktop",
                        "CFBundleShortVersionString": version}))
                else:
                    (source / name).write_bytes(b"data")
            digest = art["pack"](lane, version, source, self.temp)
            out = self.temp / ("dst-" + lane)
            art["unpack"](lane, version, digest, self.temp, out)
            self.assertEqual({p.name for p in out.iterdir()}, art["names"](lane, version))
            with self.assertRaisesRegex(SystemExit, "digest"):
                art["unpack"](lane, version, "0" * 64, self.temp, out)

    def test_hostile_inputs(self):
        archive = self.temp / "x64.tar"
        for path, kind in [("Hanzo.app/../../escape", tarfile.REGTYPE),
                           ("Hanzo.app/alias", tarfile.SYMTYPE), ("Hanzo.app/link", tarfile.LNKTYPE),
                           ("Hanzo.app/device", tarfile.CHRTYPE), ("/abs", tarfile.REGTYPE)]:
            with tarfile.open(archive, "w") as tar:
                member = tarfile.TarInfo(path)
                member.type = kind
                member.linkname = "/tmp"
                tar.addfile(member, io.BytesIO())
            with self.assertRaises(SystemExit):
                art["unpack"]("x64", version, art["sha256"](archive), self.temp, self.temp / "out")

    def test_separation(self):
        (self.temp / "dist").mkdir()
        (self.temp / "dist/fake.exe").write_bytes(b"data")
        env = {"ACTIONS_ID_TOKEN_REQUEST_URL": "https://issuers.invalid/?job=1",
               "ACTIONS_ID_TOKEN_REQUEST_TOKEN": "token", "V": version, "RUNNER_TEMP": str(self.temp)}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch("subprocess.run") as run, \
                mock.patch.dict(credentials.__globals__, {"request": mock.Mock(return_value="dummy")}):
            credentials("sign")
            req = credentials.__globals__["request"]
            self.assertEqual(len(req.call_args_list), 9)
            self.assertEqual(req.call_args_list[1].kwargs["form"]["client_id"], "hanzo-desktop-sign")
            self.assertEqual(len(run.call_args_list), 2)
            apple, updater = [c.kwargs["env"] for c in run.call_args_list]
            self.assertNotIn("TAURI_SIGNING_PRIVATE_KEY", apple)
            self.assertNotIn("APPLE_CERTIFICATE", updater)
            self.assertNotIn("ACTIONS_ID_TOKEN_REQUEST_TOKEN", apple)
            self.assertNotIn("ACTIONS_ID_TOKEN_REQUEST_TOKEN", updater)

    def test_minisign(self):
        def openssl(*args):
            return subprocess.check_output(["openssl", *args], cwd=self.temp)

        def sign(data):
            (self.temp / "message").write_bytes(data)
            return openssl("pkeyutl", "-sign", "-inkey", "key", "-rawin", "-in", "message")

        openssl("genpkey", "-algorithm", "ED25519", "-out", "key")
        pub = b"Ed12345678" + openssl("pkey", "-in", "key", "-pubout", "-outform", "DER")[-32:]
        path = self.temp / "file"
        path.write_bytes(b"sample")
        sig = sign(hashlib.blake2b(path.read_bytes()).digest())
        comment = b"timestamp:12345\tfile:file\tversion:" + version.encode()
        encode = base64.b64encode
        (self.temp / "file.sig").write_bytes(encode(b"untrusted comment: test\n" +
            encode(b"ED12345678" + sig) + b"\ntrusted comment: " + comment +
            b"\n" + encode(sign(sig + comment)) + b"\n"))
        verify(path, pub, "openssl", version)
        with self.assertRaises(SystemExit):
            verify(path, pub, "openssl", "9.9.9")
        path.write_bytes(b"tampered")
        with self.assertRaises(subprocess.CalledProcessError):
            verify(path, pub, "openssl", version)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Single-use workload exchange. Never export key material to later steps."""
import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(url, field, token=None, form=None):
    headers = {"Authorization": "Bearer " + token} if token else {}
    body = urlencode(form).encode() if form else None
    req = Request(url, data=body, headers=headers)
    with build_opener(NoRedirects()).open(req, timeout=30) as res:
        data = json.load(res)
    value = data.get(field)
    if not isinstance(value, str) or not value:
        raise SystemExit(f"missing {field} from {urlsplit(url).hostname}")
    return value


def credentials(role, names):
    endpoint = "https://kms.hanzo.ai"
    url = os.environ.pop("ACTIONS_ID_TOKEN_REQUEST_URL")
    if urlsplit(url).scheme != "https":
        raise SystemExit("HTTPS identity endpoint required")
    assertion = request(url + "&audience=https://hanzo.ai", "value",
                        os.environ.pop("ACTIONS_ID_TOKEN_REQUEST_TOKEN"))
    bearer = request(endpoint + "/v1/iam/oauth/token", "access_token", form={
        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
        "client_id": "hanzo-desktop-" + role, "assertion": assertion})
    return {name: request(endpoint + "/v1/kms/secrets/desktop/" + name + "?env=prod",
                          "value", bearer) for name in names}


def main(role):
    dist = Path(os.environ["RUNNER_TEMP"]) / "dist"
    if role == "sign":
        apple = ("APPLE_CERTIFICATE", "APPLE_CERTIFICATE_PASSWORD", "APPLE_API_ISSUER",
                 "APPLE_API_KEY", "APPLE_API_PRIVATE_KEY")
        updater = ("TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD")
        values = credentials(role, apple + updater)
        subprocess.run(["bash", "scripts/macos-apple-signing.sh", "verify-and-notarize"],
                       env={**os.environ, **{k: values[k] for k in apple}}, check=True)
        cli = dist.parent / "tools/node_modules/@tauri-apps/cli/tauri.js"
        for path in sorted(dist.iterdir()):
            if not path.name.endswith((".AppImage", ".deb", ".rpm", ".exe", ".app.tar.gz")):
                continue
            subprocess.run(["node", str(cli), "signer", "sign", "--app-version",
                            os.environ["V"], str(path)], check=True, stdout=subprocess.DEVNULL,
                           env={**os.environ, **{k: values[k] for k in updater}})
    elif role == "publish":
        msix, = dist.glob("*.msix")
        keys = ("MSSTORE_TENANT_ID", "MSSTORE_CLIENT_ID", "MSSTORE_CLIENT_SECRET",
                "MSSTORE_PRODUCT_ID")
        values = credentials(role, keys)
        subprocess.run(["msstore", "reconfigure", "-t", values[keys[0]], "-c", values[keys[1]],
                        "-cs", values[keys[2]], "-s", values[keys[3]]], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(["msstore", "publish", str(msix), "-id", values[keys[3]]], check=True)
    else:
        raise SystemExit("invalid role")


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except subprocess.CalledProcessError as error:
        raise SystemExit(f"release command failed with exit code {error.returncode}") from None

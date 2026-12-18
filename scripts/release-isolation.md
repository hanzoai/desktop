# Desktop release cutover

This workflow must land with the matching app change. It will refuse old
branch or tag inputs and cannot run an old prepare.sh that still calls KMS.
Wait for in-flight legacy releases to finish before switching dispatchers.

1. Protect the main branch and restrict the desktop-build, desktop-sign and
   desktop-publish environments to main. Require approval for signing and
   publishing. Populate only desktop-build with DESKTOP_SOURCE_READ_TOKEN.
   This token needs contents read on hanzo-inc/app and its private Cargo
   dependencies. The app dispatcher separately needs Actions write on
   hanzoai/desktop. Verify the selected app SHA is reviewed before approving.
2. Before enabling dispatch, configure the signing IAM policy for GitHub
   repository 1353750648, owner 16248274, workflow_dispatch,
   refs/heads/main, caller hanzoai/desktop/.github/workflows/release.yml@refs/heads/main
   and protected environment desktop-sign. Authorize the exact reusable
   workflow hanzoai/desktop/.github/workflows/sign.yml@refs/heads/main with
   its reviewed 40-character job_workflow_sha. Local workflow reuse means
   this is the caller commit, so refresh that pin after each main update
   before releasing. The app SHA is a different input. The signing principal
   needs only the five Apple and two updater keys under desktop in production.
   Confirm the trust anchor in scripts/release-updater.pub against the installed
   app before approving the first release. The new signer constructs a simple
   DMG containing Hanzo.app and an Applications link. Check this presentation,
   notarization and installation on a real Mac.
3. For optional MSIX packaging, supply public MSIX_PUBLISHER and
   MSSTORE_IDENTITY_NAME values if needed. Optional Microsoft Store submission
   requires a separate pin for store.yml under desktop-publish and access
   only to the four Store credentials. Set MSSTORE_CLI_URL and MSSTORE_CLI_SHA256
   on the protected environment from a reviewed Microsoft Linux x64 release
   ZIP containing the msstore executable. Enable DESKTOP_SUBMIT_STORE=true
   at repository level only after validating these settings. Standard GitHub
   publishing uses the job token and does not require this Store setup.
4. Qualify on a controlled test release before revoking legacy access. Check the
   six immutable build transfers and the signed transfer, all eight updater
   signatures, the final checksums, native app launch and the upgrade path.
   Workflow artifacts on this public repository can expose pre-release
   binaries to readers for two days. Never include source trees or secrets.
   Existing release tags and drafts are never reused automatically. Investigate
   any old draft or failed upload separately before starting a fresh run.

Offline checks use Python 3, Bash, jq, Git and OpenSSL 3.

```sh
python3 -I scripts/test-release-isolation.py
bash scripts/test-linux-release.sh
bash scripts/test-macos-release-signing.sh
bash scripts/test-windows-msix-manifest.sh
```

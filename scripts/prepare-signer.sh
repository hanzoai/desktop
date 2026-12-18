#!/usr/bin/env bash
# Exact package integrity values from pnpm-lock.yaml. Do not install or execute
# package scripts on the signing runner.
set -euo pipefail
[[ "$(uname -m)" == arm64 ]]
dir="$RUNNER_TEMP/tools/node_modules/@tauri-apps"
mkdir -p "$dir"
fetch() {
  local pkg=$1 integrity=$2
  curl -fsSL --retry 3 "https://registry.npmjs.org/@tauri-apps/$pkg/-/$pkg-2.12.6.tgz" -o "$dir/$pkg.tgz"
  [[ "$(openssl dgst -sha512 -binary "$dir/$pkg.tgz" | openssl base64 -A)" == "$integrity" ]]
  mkdir "$dir/$pkg"
  tar -xzf "$dir/$pkg.tgz" -C "$dir/$pkg" --strip-components 1
}
fetch cli '/cOeQgqq8PBDPODOjjT0YHs4qxKCHcQMWMiBm4rLM3JNr9mZE+PHNKOK4zAkhIUtYMNL/0fweW48VNvzD1AbqA=='
fetch cli-darwin-arm64 'Uokwk1hFfJoG54+kD8iU0St33jAIkNvojnjEfBZ6UbL5rnM10AiFwUS/2DHTJ9R4/Kba4U44v7djfMuWFTQgeg=='
node "$dir/cli/tauri.js" signer sign --help | grep -q -- --app-version

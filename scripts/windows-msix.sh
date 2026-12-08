#!/usr/bin/env bash
set -euo pipefail

# Build Microsoft Store MSIX packages (AppxManifest.xml + makeappx.exe) and
# WinGet (microsoft/winget-pkgs) manifests for Hanzo Desktop on Windows.
#
#   windows-msix.sh prepare <version> <exe_path> <hanzod_exe> <icons_dir> <staging_dir> [arch]
#   windows-msix.sh pack <staging_dir> <output_msix>
#   windows-msix.sh winget <version> <installer_url> <installer_sha256> <out_dir>
#
# Partner Center overrides (read from env / KMS):
#   MSSTORE_IDENTITY_NAME   default: HanzoAI.HanzoDesktop
#   MSSTORE_PUBLISHER       default: CN=Hanzo AI, Inc.
#   MSSTORE_DISPLAY_NAME    default: Hanzo Desktop
#   MSSTORE_PUBLISHER_NAME  default: Hanzo AI, Inc.

fail() {
  printf 'windows-msix: %s\n' "$*" >&2
  exit 1
}

normalize_msix_version() {
  local raw=${1#v} core
  # Strip any prerelease/build suffix; MSIX strictly requires 4 numeric parts (X.Y.Z.0).
  core=${raw%%-*}
  core=${core%%+*}
  if [[ "$core" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
    printf '%s.%s.%s.0' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}"
  elif [[ "$core" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
    printf '%s' "$core"
  else
    fail "cannot convert '$1' to 4-part MSIX version"
  fi
}

xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g'
}

cmd_prepare() {
  [[ "$#" -ge 5 && "$#" -le 6 ]] || fail 'usage: windows-msix.sh prepare <version> <exe_path> <hanzod_exe> <icons_dir> <staging_dir> [x64|arm64]'
  local version=$1 exe_path=$2 hanzod_exe=$3 icons_dir=$4 staging_dir=$5 arch=${6:-x64}
  local msix_ver identity publisher display_name pub_display

  case "$arch" in
    x64|arm64) ;;
    *) fail "unsupported MSIX architecture: $arch" ;;
  esac
  [[ -f "$exe_path" ]] || fail "missing desktop executable: $exe_path"
  [[ -f "$hanzod_exe" ]] || fail "missing hanzod executable: $hanzod_exe"
  [[ -d "$icons_dir" ]] || fail "missing icons directory: $icons_dir"

  msix_ver=$(normalize_msix_version "$version")
  identity=$(xml_escape "${MSSTORE_IDENTITY_NAME:-HanzoAI.HanzoDesktop}")
  publisher=$(xml_escape "${MSSTORE_PUBLISHER:-CN=Hanzo AI, Inc.}")
  display_name=$(xml_escape "${MSSTORE_DISPLAY_NAME:-Hanzo Desktop}")
  pub_display=$(xml_escape "${MSSTORE_PUBLISHER_NAME:-Hanzo AI, Inc.}")

  rm -rf "$staging_dir"
  mkdir -p "$staging_dir/Assets"

  cp "$exe_path" "$staging_dir/hanzo-desktop.exe"
  cp "$hanzod_exe" "$staging_dir/hanzod.exe"

  # Stage required Microsoft Store logo tiles (already present in desktop/src-tauri/icons).
  local tile
  for tile in \
    StoreLogo.png \
    Square44x44Logo.png \
    Square71x71Logo.png \
    Square150x150Logo.png \
    Square310x310Logo.png; do
    if [[ -f "$icons_dir/$tile" ]]; then
      cp "$icons_dir/$tile" "$staging_dir/Assets/$tile"
    elif [[ -f "$icons_dir/128x128@2x.png" ]]; then
      cp "$icons_dir/128x128@2x.png" "$staging_dir/Assets/$tile"
    else
      fail "missing Store tile $tile in $icons_dir"
    fi
  done

  cat > "$staging_dir/AppxManifest.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity
    Name="${identity}"
    Publisher="${publisher}"
    Version="${msix_ver}"
    ProcessorArchitecture="${arch}" />
  <Properties>
    <DisplayName>${display_name}</DisplayName>
    <PublisherDisplayName>${pub_display}</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-us" />
  </Resources>
  <Applications>
    <Application
      Id="HanzoDesktop"
      Executable="hanzo-desktop.exe"
      EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${display_name}"
        Description="Private local AI, coding agents, and Hanzo Node"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\Square150x150Logo.png"
        Square44x44Logo="Assets\Square44x44Logo.png">
        <uap:DefaultTile
          Square71x71Logo="Assets\Square71x71Logo.png"
          Square310x310Logo="Assets\Square310x310Logo.png" />
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <Capability Name="privateNetworkClientServer" />
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
EOF
  printf 'prepared MSIX staging dir %s (version=%s arch=%s)\n' "$staging_dir" "$msix_ver" "$arch"
}

find_makeappx() {
  if [[ -n "${MAKEAPPX:-}" && -x "$MAKEAPPX" ]]; then
    printf '%s' "$MAKEAPPX"
    return 0
  fi
  if command -v makeappx.exe >/dev/null 2>&1; then
    command -v makeappx.exe
    return 0
  fi
  local candidate
  for candidate in /c/Program\ Files\ \(x86\)/Windows\ Kits/10/bin/*/x64/makeappx.exe; do
    if [[ -f "$candidate" ]]; then
      printf '%s' "$candidate"
      return 0
    fi
  done
  return 1
}

cmd_pack() {
  [[ "$#" -eq 2 ]] || fail 'usage: windows-msix.sh pack <staging_dir> <output_msix>'
  local staging_dir=$1 output_msix=$2 makeappx_bin
  [[ -f "$staging_dir/AppxManifest.xml" ]] || fail "missing AppxManifest.xml in $staging_dir"
  makeappx_bin=$(find_makeappx) || fail "makeappx.exe not found; install Windows 10/11 SDK or set MAKEAPPX"
  mkdir -p "$(dirname "$output_msix")"
  rm -f "$output_msix"
  "$makeappx_bin" pack /d "$staging_dir" /p "$output_msix" /o
  [[ -f "$output_msix" && -s "$output_msix" ]] || fail "makeappx failed to produce $output_msix"
  printf 'packed MSIX %s\n' "$output_msix"
}

cmd_winget() {
  [[ "$#" -eq 4 ]] || fail 'usage: windows-msix.sh winget <version> <installer_url> <installer_sha256> <out_dir>'
  local version=${1#v} url=$2 sha256=${3^^} out_dir=$4
  [[ "$sha256" =~ ^[0-9A-F]{64}$ ]] || fail "invalid SHA256 for WinGet manifest: $3"
  mkdir -p "$out_dir"

  cat > "$out_dir/Hanzo.Desktop.yaml" <<EOF
PackageIdentifier: Hanzo.Desktop
PackageVersion: ${version}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.6.0
EOF

  cat > "$out_dir/Hanzo.Desktop.installer.yaml" <<EOF
PackageIdentifier: Hanzo.Desktop
PackageVersion: ${version}
InstallerLocale: en-US
MinimumOSVersion: 10.0.19041.0
InstallerType: nullsoft
Scope: user
InstallModes:
  - interactive
  - silent
InstallerSwitches:
  Silent: /S
  SilentWithProgress: /S
UpgradeBehavior: install
Installers:
  - Architecture: x64
    InstallerUrl: ${url}
    InstallerSha256: ${sha256}
ManifestType: installer
ManifestVersion: 1.6.0
EOF

  cat > "$out_dir/Hanzo.Desktop.locale.en-US.yaml" <<EOF
PackageIdentifier: Hanzo.Desktop
PackageVersion: ${version}
PackageLocale: en-US
Publisher: Hanzo AI, Inc.
PublisherUrl: https://hanzo.ai
PublisherSupportUrl: https://github.com/hanzoai/desktop/issues
PackageName: Hanzo Desktop
PackageUrl: https://hanzo.app
License: Apache-2.0
ShortDescription: Private local AI, coding agents, and Hanzo Node desktop app
Tags:
  - ai
  - llm
  - local-ai
  - coding-agent
  - hanzo
ManifestType: defaultLocale
ManifestVersion: 1.6.0
EOF
  printf 'generated WinGet 1.6 manifests in %s (version=%s)\n' "$out_dir" "$version"
}

action=${1:-}
shift || true
case "$action" in
  prepare) cmd_prepare "$@" ;;
  pack) cmd_pack "$@" ;;
  winget) cmd_winget "$@" ;;
  *) fail 'usage: windows-msix.sh <prepare|pack|winget> ...' ;;
esac

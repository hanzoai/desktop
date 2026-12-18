#!/usr/bin/env bash
set -euo pipefail

# Regression tests for MSIX AppxManifest.xml Publisher X.500 quoting & validation.
repo_root=$(cd "$(dirname "$0")/.." && pwd)
script="$repo_root/scripts/windows-msix-manifest.sh"
release_yml="$repo_root/.github/workflows/release.yml"
ci_yml="$repo_root/.github/workflows/ci.yml"

bash -n "$script"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

write_manifest() {
  local path=$1 publisher_attr=$2
  cat > "$path" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity
    Name="HanzoAI.HanzoDesktop"
    Publisher="${publisher_attr}"
    Version="1.2.9.0"
    ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>Hanzo Desktop</DisplayName>
    <PublisherDisplayName>Hanzo AI, Inc.</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
  </Properties>
</Package>
EOF
}

validate_manifest() {
  local manifest=$1 expected=$2
  python3 - "$manifest" "$expected" <<'PY'
import re, sys, xml.etree.ElementTree as ET
from pathlib import Path

manifest_path, expected = sys.argv[1], sys.argv[2]
# Exact ST_Publisher XSD pattern enforced by Microsoft MakeAppx (error C00CE169).
RDN_KEY = r'(?:CN|L|O|OU|E|C|S|STREET|T|G|I|SN|DC|SERIALNUMBER|Description|PostalCode|POBox|Phone|X21Address|dnQualifier|(?:OID\.(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*))+))'
RDN_VAL = r'(?:[^,+="<>#;]+|".*")'
ST_PUBLISHER_RE = re.compile(rf'^{RDN_KEY}={RDN_VAL}(?:, {RDN_KEY}={RDN_VAL})*$')

assert not ST_PUBLISHER_RE.match("CN=Hanzo AI, Inc."), "regex must reject unquoted comma in CN"

tree = ET.parse(manifest_path)
root = tree.getroot()
ns = {"f": "http://schemas.microsoft.com/appx/manifest/foundation/windows10"}
ident = root.find("f:Identity", ns)
assert ident is not None, "missing Identity element"
pub = ident.attrib["Publisher"]
assert pub == expected, f"expected Publisher {expected!r}, got {pub!r}"
assert ST_PUBLISHER_RE.match(pub), f"Publisher {pub!r} violates MakeAppx ST_Publisher pattern"
if '"' in pub:
    raw_xml = Path(manifest_path).read_text(encoding="utf-8")
    escaped = pub.replace('"', '&quot;')
    assert f'Publisher="{escaped}"' in raw_xml, f"expected XML-escaped Publisher={escaped!r}"
PY
}

# 1. Repairs broken unquoted comma in CN (run 50183096952 failure mode).
m1="$tmp/unquoted.xml"
write_manifest "$m1" 'CN=Hanzo AI, Inc.'
MSIX_PUBLISHER="" bash "$script" normalize "$m1"
validate_manifest "$m1" 'CN="Hanzo AI, Inc."'

# 2. Idempotent on already-quoted XML-escaped Publisher.
before=$(cat "$m1")
MSIX_PUBLISHER="" bash "$script" normalize "$m1"
after=$(cat "$m1")
[[ "$before" == "$after" ]] || { echo "normalize was not idempotent" >&2; exit 1; }

# 3. Preserves Partner Center GUID Publisher unchanged.
m2="$tmp/guid.xml"
write_manifest "$m2" 'CN=12345678-ABCD-EF01-2345-6789ABCDEF01'
MSIX_PUBLISHER="" bash "$script" normalize "$m2"
validate_manifest "$m2" 'CN=12345678-ABCD-EF01-2345-6789ABCDEF01'

# 4. Honors MSIX_PUBLISHER env override and quotes commas in multi-RDN DN.
m3="$tmp/override.xml"
write_manifest "$m3" 'CN=Hanzo AI, Inc.'
MSIX_PUBLISHER='CN=Hanzo AI, Inc., O=Hanzo AI, Inc., C=US' bash "$script" normalize "$m3"
validate_manifest "$m3" 'CN="Hanzo AI, Inc.", O="Hanzo AI, Inc.", C=US'

# 5. Rejects malformed Publisher without X.500 RDN key.
m4="$tmp/bad.xml"
write_manifest "$m4" 'Hanzo AI, Inc.'
if MSIX_PUBLISHER="" bash "$script" normalize "$m4" >/dev/null 2>&1; then
  echo "expected failure for malformed Publisher" >&2
  exit 1
fi

# 6. Handle an older tagged manifest without removing valid large tiles.
m5="$tmp/tiles.xml"
write_manifest "$m5" 'CN=Hanzo AI, Inc.'
sed -e '/<\/Package>/i\
  <uap:DefaultTile Square71x71Logo="small.png" Square310x310Logo="orphan.png" />\
  <uap:DefaultTile Square310x310Logo="large.png" Wide310x150Logo="wide.png" />' \
  "$m5" > "$tmp/staged.xml"
MSIX_PUBLISHER="" bash "$script" normalize "$tmp/staged.xml"
validate_manifest "$tmp/staged.xml" 'CN="Hanzo AI, Inc."'
grep -Fq 'Square71x71Logo="small.png"' "$tmp/staged.xml"
grep -Fq 'Square310x310Logo="large.png"' "$tmp/staged.xml"
grep -Fq 'Wide310x150Logo="wide.png"' "$tmp/staged.xml"
grep -Fq 'xmlns:rescap=' "$tmp/staged.xml"
if grep -Fq 'orphan.png' "$tmp/staged.xml"; then exit 1; fi

# 7. Verify release.yml runs windows-msix-manifest.sh between prepare and pack,
# and ci.yml runs this regression test.
python3 - "$release_yml" "$ci_yml" <<'PY'
import re, sys
from pathlib import Path

rel = Path(sys.argv[1]).read_text(encoding="utf-8")
ci = Path(sys.argv[2]).read_text(encoding="utf-8")

ws = re.search(r'^  windows-store:\n(.*?)(?=^  \w[\w-]*:|\Z)', rel, re.M | re.S)
assert ws, "missing windows-store job in release.yml"
ws_job = ws.group(1)

prep_pos = ws_job.index('windows-msix.sh" prepare')
norm_pos = ws_job.index('scripts/windows-msix-manifest.sh normalize')
pack_pos = ws_job.index('windows-msix.sh" pack')
assert prep_pos < norm_pos < pack_pos, \
    "windows-store must run windows-msix-manifest.sh normalize between prepare and pack"
assert "scripts/test-windows-msix-manifest.sh" in ci, \
    "ci.yml must run scripts/test-windows-msix-manifest.sh"
PY

echo "Windows MSIX AppxManifest Publisher regression tests passed"

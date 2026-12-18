#!/usr/bin/env bash
set -euo pipefail

# Validate and normalize Identity[@Publisher] in a staged MSIX AppxManifest.xml
# against Microsoft MakeAppx's ST_Publisher X.500 pattern (error C00CE169).
#
#   windows-msix-manifest.sh normalize <AppxManifest.xml>
#
# Optional env:
#   MSIX_PUBLISHER  overrides the manifest Publisher value before normalization.

fail() {
  printf 'windows-msix-manifest: %s\n' "$*" >&2
  exit 1
}

xml_unescape() {
  printf '%s' "$1" | sed -e 's/&quot;/"/g' -e 's/&lt;/</g' -e 's/&gt;/>/g' -e 's/&amp;/\&/g'
}

xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g'
}

normalize_msix_publisher() {
  local raw=$1
  [[ -n "$raw" ]] || fail "MSIX Publisher must not be empty"

  local rdn_key='(CN|L|O|OU|E|C|S|STREET|T|G|I|SN|DC|SERIALNUMBER|Description|PostalCode|POBox|Phone|X21Address|dnQualifier|OID\.(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*))+)'
  local rdn_val='([^,+="<>#;]+|"[^"]+")'
  local full_re="^${rdn_key}=${rdn_val}(, ${rdn_key}=${rdn_val})*$"

  if [[ "$raw" =~ $full_re ]]; then
    printf '%s' "$raw"
    return 0
  fi

  local rest=$raw out="" key val part
  local sep_re="^(.+), (${rdn_key}=.*)$"
  local -a parts=()
  while [[ "$rest" =~ $sep_re ]]; do
    parts=("${BASH_REMATCH[2]}" ${parts[@]+"${parts[@]}"})
    rest="${BASH_REMATCH[1]}"
  done
  parts=("$rest" ${parts[@]+"${parts[@]}"})

  local item_re="^${rdn_key}=(.*)$"
  local safe_val_re='^([^,+="<>#;]+|"[^"]+")$'
  for part in "${parts[@]}"; do
    [[ "$part" =~ $item_re ]] || fail "invalid MSIX Publisher X.500 RDN: $part"
    key="${BASH_REMATCH[1]}"
    val="${part#*=}"
    [[ -n "$val" ]] || fail "empty RDN value in MSIX Publisher: $raw"
    if [[ ! "$val" =~ $safe_val_re ]]; then
      [[ "$val" != *\"* ]] || fail "unescaped quote in MSIX Publisher RDN: $part"
      val="\"$val\""
    fi
    if [[ -n "$out" ]]; then
      out="${out}, ${key}=${val}"
    else
      out="${key}=${val}"
    fi
  done

  [[ "$out" =~ $full_re ]] || fail "invalid MSIX Publisher X.500 distinguished name: $raw"
  printf '%s' "$out"
}

cmd_normalize() {
  [[ "$#" -eq 1 ]] || fail 'usage: windows-msix-manifest.sh normalize <AppxManifest.xml>'
  local manifest=$1
  [[ -f "$manifest" ]] || fail "missing AppxManifest.xml: $manifest"

  local tmp in_identity=0 found=0 line prefix after old_escaped raw norm new_escaped
  tmp=$(mktemp "${manifest}.XXXXXX")
  trap 'rm -f "$tmp"' RETURN

  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$in_identity" -eq 0 && "$line" == *"<Identity"* ]]; then
      in_identity=1
    fi
    if [[ "$in_identity" -eq 1 && "$found" -eq 0 && "$line" == *'Publisher="'* ]]; then
      prefix="${line%%Publisher=\"*}"
      after="${line#*Publisher=\"}"
      old_escaped="${after%%\"*}"
      if [[ -n "${MSIX_PUBLISHER:-}" ]]; then
        raw="$MSIX_PUBLISHER"
      else
        raw=$(xml_unescape "$old_escaped")
      fi
      norm=$(normalize_msix_publisher "$raw")
      new_escaped=$(xml_escape "$norm")
      line="${prefix}Publisher=\"${new_escaped}\"${after#*\"}"
      found=1
    fi
    if [[ "$in_identity" -eq 1 && "$line" == *">"* ]]; then
      in_identity=0
    fi
    printf '%s\n' "$line" >> "$tmp"
  done < "$manifest"

  [[ "$found" -eq 1 ]] || fail "missing Identity[@Publisher] attribute in $manifest"
  # Older app tags generated a large tile without its required wide tile.
  # Keep namespace prefixes (including IgnorableNamespaces) and valid pairs.
  if grep -Fq 'Square310x310Logo' "$tmp"; then
    python3 - "$tmp" <<'PY'
from pathlib import Path
import sys
from xml.dom import minidom

path = Path(sys.argv[1])
uap = "http://schemas.microsoft.com/appx/manifest/uap/windows10"
with minidom.parse(str(path)) as doc:
    changed = False
    for tile in doc.getElementsByTagNameNS(uap, "DefaultTile"):
        if tile.hasAttribute("Square310x310Logo") and not tile.getAttribute("Wide310x150Logo"):
            tile.removeAttribute("Square310x310Logo")
            changed = True
    if changed:
        path.write_bytes(doc.toxml(encoding="utf-8"))
PY
  fi
  mv "$tmp" "$manifest"
  trap - RETURN
}

action=${1:-}
shift || true
case "$action" in
  normalize) cmd_normalize "$@" ;;
  *) fail 'usage: windows-msix-manifest.sh normalize <AppxManifest.xml>' ;;
esac

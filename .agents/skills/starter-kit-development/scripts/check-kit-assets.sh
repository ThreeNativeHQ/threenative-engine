#!/bin/bash
# Prove the minimal-asset rule on a kept scaffold: its assets/ holds only mannequin-combat.glb
# plus `*-PROVENANCE.md` attribution files (every scaffold ships mannequin-PROVENANCE.md).
# Usage: check-kit-assets.sh <kept scaffold root>   (the TN_TEMPLATE_KEEP root, or one kit inside it)
set -euo pipefail
root="${1:?usage: check-kit-assets.sh <kept scaffold root>}"
asset_dirs=$(find "$root" -type d -name assets -not -path "*/node_modules/*" -not -path "*/dist/*")
if [ -z "$asset_dirs" ]; then
  echo "FAIL $root: no assets directory found" >&2
  exit 1
fi
status=0
while IFS= read -r assets; do
  extra=$(find "$assets" -type f ! -name mannequin-combat.glb ! -name "*-PROVENANCE.md" | sort)
  if [ -n "$extra" ]; then
    echo "FAIL ${assets}: files beyond mannequin-combat.glb and *-PROVENANCE.md:"
    echo "$extra"
    status=1
  else
    echo "ok   ${assets}"
  fi
done <<< "$asset_dirs"
exit "$status"

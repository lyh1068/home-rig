#!/bin/bash
# build.sh - makes the installable package, dist/home-rig-VERSION.mcpb, from the manifest, the icon, the licence and server/.
# The same source always gives the same file, so two builds can be compared by their checksum.
set -euo pipefail
cd "$(dirname "$0")"
export TZ=UTC LC_ALL=C
V=$(node -p "require('./manifest.json').version")
OUT="$PWD/dist/home-rig-$V.mcpb"
S=$(mktemp -d); trap 'rm -rf "$S"' EXIT
cp -R manifest.json icon.png ../LICENSE server "$S/"
cd "$S"
find . -name .DS_Store -delete
find . -type f -exec chmod 644 {} + -exec touch -t 202601010000 {} +
mkdir -p "$(dirname "$OUT")"; rm -f "$OUT"
find . -type f | sed 's|^\./||' | sort | zip -X -q "$OUT" -@
shasum -a 256 "$OUT"

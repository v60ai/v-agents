#!/usr/bin/env bash
# Write the ChatGPT and Codex package to a ZIP: scripts/zip-openai.sh <out.zip>
set -euo pipefail
[[ $# -eq 1 && $1 == *.zip ]] || { echo "usage: $0 <out.zip>" >&2; exit 2; }
out=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$(dirname "$0")/../openai/v-deploy"
zip -qrX "$tmp/package.zip" . -x '*.DS_Store'
mv -f "$tmp/package.zip" "$out"
echo "wrote $out"

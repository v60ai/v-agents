#!/usr/bin/env bash
# Refresh the CLI and both plugin packages from what buildonv.com publishes. Review the diff before you commit.
# `sync.sh cli` refreshes only the CLI (the workflow builds the plugins in a step of its own).
set -euo pipefail
cd "$(dirname "$0")"
site=https://buildonv.com
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsS "$site/cli/v.tgz" | tar -xz -C "$tmp"
rm -rf cli
mv "$tmp/package" cli
cp LICENSE cli/LICENSE
cp cli-README.md cli/README.md   # the npm page
node -e '
const fs = require("fs"), p = JSON.parse(fs.readFileSync("cli/package.json"));
p.license = "MIT";
p.repository = { type: "git", url: "git+https://github.com/v60ai/v-agents.git", directory: "cli" };
fs.writeFileSync("cli/package.json", JSON.stringify(p, null, 2) + "\n");'
[[ ${1:-} == cli ]] || node scripts/build-plugins.mjs

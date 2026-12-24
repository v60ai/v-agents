#!/usr/bin/env bash
# Package the committed plugin tree. Never include runner files or portal credentials.
set -euo pipefail

case "$1" in
  claude)
    dir=plugins/v-deploy
    endpoint=https://buildonv.com/mcp/claude
    portal=https://claude.ai/directory/manage
    ;;
  chatgpt)
    dir=openai/v-deploy
    endpoint=https://buildonv.com/mcp/chatgpt
    portal=https://platform.openai.com/plugins
    ;;
  *) echo "Expected claude or chatgpt" >&2; exit 2 ;;
esac

version=$(jq -er '.version' "$dir/plugin.json")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
tree=$(git rev-parse "HEAD:$dir")
file="v-deploy-$1-$version-$tree.zip"
jq -e --arg url "$endpoint" '.mcpServers.v.url == $url' "$dir/mcp.json" >/dev/null
if [[ $1 == claude ]]; then
  jq -e --arg url "$endpoint" '.mcpServers.v.url == $url' "$dir/.mcp.json" >/dev/null
  jq -e --arg v "$version" '.version == $v' "$dir/.claude-plugin/plugin.json" >/dev/null
else
  jq -e '.extensions["com.openai"].review.test_cases |
    (.positive | length) >= 5 and (.negative | length) >= 3' "$dir/plugin.json" >/dev/null
  if grep -q 'Do not submit this package before' "$dir/README.md"; then
    echo '::error::ChatGPT package still marked as blocked. See v-agents PR #2.'
    exit 1
  fi
fi

# Retry a failed upload next hour. A manual dispatch always makes a fresh download.
if [[ ${GITHUB_EVENT_NAME:-} == schedule ]]; then
  count=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$file" \
    --jq '[.artifacts[] | select(.expired == false and .workflow_run.head_branch == "main")] | length')
  if (( count > 0 )); then
    echo "Existing artifact for $1 $version ($tree)" >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
fi

git archive --format=zip -o "$file" "HEAD:$dir"
echo "file=$file" >> "$GITHUB_OUTPUT"
{
  echo "### $1 $version"
  echo "[Review files]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/tree/$(git rev-parse HEAD)/$dir) · [Open portal]($portal)"
  if [[ $1 == claude ]]; then
    echo "Use the connected repository and path $dir. The archive is for inspection."
  else
    echo "Upload this ZIP directly after checking the reviewer login, domain verification and demo video."
  fi
  echo
  echo "SHA-256: $(shasum -a 256 "$file" | cut -d' ' -f1)"
} >> "$GITHUB_STEP_SUMMARY"

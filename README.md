# V: hosting for apps your AI built

[V](https://buildonv.com) gives a website or Docker app made with an AI agent a live HTTPS address. This
repository holds the public pieces that agents install.

## Install

**Claude Code**

```
/plugin marketplace add v60ai/v-agents
/plugin install v-deploy@buildonv
```

Only the MCP server: `claude mcp add --transport http v https://buildonv.com/mcp`

**Codex**

```bash
codex plugin marketplace add v60ai/v-agents     # the plugin
codex mcp add v --url https://buildonv.com/mcp  # or only the MCP server
```

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "v": { "url": "https://buildonv.com/mcp" } } }
```

**Any agent, no install:** say `build on V: https://buildonv.com/skill.md`

## Deploy without an account

In the app folder, with Node 20 or newer:

```bash
npx --yes buildonv deploy .
```

It prints a claim link. The app is deleted after 60 minutes unless a person claims it.

## What is here

| Folder | Contents |
|---|---|
| `plugins/v-deploy` | The plugin for Claude Code and Codex: MCP server and two self-contained skills |
| `openai/v-deploy` | The package for the ChatGPT and Codex directory. Not submitted; see its README |
| `plugin-src`, `scripts` | What the two packages are built from |
| `cli` | Source of the `buildonv` command |
| `examples` | A static site and a small Docker app to try |

## Keeping the packages current

`sync.sh` (and the hourly workflow) builds the skill guides from the guides buildonv.com publishes, so edit
text on the site or in `plugin-src`, not in `plugins/v-deploy/skills` or `openai`. The build stops, and writes
nothing of the package concerned, when a page is missing, empty or HTML, when the Claude plugin would point to outside instructions, or
when the ChatGPT package would mention plans, prices or payments, name a tool its server does not have or contain
certain phrases that would have the model take a password, key or token. That last check is a word filter, not a
proof: read the texts before submitting. A failure in the ChatGPT package alone does not hold back the Claude
plugin. The ChatGPT skills are written by hand in `plugin-src/openai`; only the custom domain guide
comes from the site. It raises a plugin's patch version when its
files change. `scripts/zip-openai.sh v-deploy.zip` makes the upload ZIP.

Docs for agents: [llms.txt](https://buildonv.com/llms.txt), [OpenAPI](https://buildonv.com/openapi.json).
Prices: [pricing](https://buildonv.com/pricing/). Contact: info@buildonv.com. Licence: MIT.

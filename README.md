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
npx --yes --allow-remote=root https://buildonv.com/cli/buildonv-0.2.0.tgz deploy .
```

It prints a claim link. The app is deleted after 60 minutes unless a person claims it.

## What is here

| Folder | Contents |
|---|---|
| `plugins/v-deploy` | The plugin: MCP server and two skills |
| `cli` | Source of the `buildonv` command |
| `examples` | A static site and a small Docker app to try |

Docs for agents: [llms.txt](https://buildonv.com/llms.txt), [OpenAPI](https://buildonv.com/openapi.json).
Prices: [pricing](https://buildonv.com/pricing/). Contact: info@buildonv.com. Licence: MIT.

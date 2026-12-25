# V: hosting for apps your AI built

[V](https://buildonv.com) gives a website or Docker app made with an AI agent a live HTTPS address. This
repository holds the public pieces that agents install.

## Start here: any agent, no install, no account

Tell your agent: `build on V: https://buildonv.com/skill.md`. It puts the app online right away and gives you two links: the
live app, and one to keep it. Nothing to install and no sign-in first.

The plugins below are for people who already have a V account: they ask you to sign in before anything goes online.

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

## The same from a terminal

In the app folder, with Node 20 or newer:

```bash
npx --yes buildonv deploy .
```

It prints a claim link. Run it again to update the same app, as often as you like. The app is deleted after 60 minutes
unless a person claims it; opening the link once keeps it for 24 hours.

## What is here

| Folder | Contents |
|---|---|
| `plugins/v-deploy` | The plugin for Claude Code and Codex: MCP server and two self-contained skills |
| `openai/v-deploy` | The package for the ChatGPT and Codex directory. Not submitted; see its README |
| `plugin-src`, `scripts` | What the two packages are built from |
| `cli` | Source of the `buildonv` command |
| `examples` | A static site and a small Docker app to try |

## Keeping the packages current

The skills of both packages are written by hand in `plugin-src`; `sync.sh` (and the hourly workflow) builds the
packages and takes only the custom domain guide from buildonv.com. Edit `plugin-src`, not
`plugins/v-deploy/skills` or `openai`. The build stops, and writes
nothing of the package concerned, when the page is missing, empty or HTML, when a skill would name a tool the server does
not have or point to outside instructions, when a Claude skill would have the agent run a download or read a
credential, or when the ChatGPT package would mention plans, prices or payments or contain
certain phrases that would have the model take a password, key or token. That last check is a word filter, not a
proof: read the texts before submitting. A failure in the ChatGPT package alone does not hold back the Claude
plugin. It raises a plugin's patch version when its
files change. `scripts/zip-openai.sh v-deploy.zip` makes the upload ZIP.

Docs for agents: [llms.txt](https://buildonv.com/llms.txt), [OpenAPI](https://buildonv.com/openapi.json).
Prices: [pricing](https://buildonv.com/pricing/). Contact: info@buildonv.com. Licence: MIT.

## Directory submissions

After a successful hourly plugin build, the [publish workflow](https://github.com/v60ai/v-agents/actions/workflows/publish.yml)
packages the exact commit from sync. Each plugin gets a separate ZIP when its folder changes
or its previous artifact expires after 30 days. Run the workflow manually on main to rebuild
both downloads. If the ChatGPT build alone fails, Claude still gets packaged. The job summary links to the source and portal and gives the ZIP checksum.
The artifact name includes the plugin version and Git tree ID. A failed upload retries on
the next scheduled run. These read-only jobs do not control npm publication.

- [ChatGPT](https://platform.openai.com/plugins) takes the downloaded ChatGPT ZIP directly.
  Check business and domain verification, reviewer access, demo video and review cases first.
  [OpenAI](https://developers.openai.com/plugins/deploy/submission) checks eligible changes
  to an already published remote server automatically. Skills and listing updates need a new ZIP.
- [Claude](https://claude.ai/directory/manage) uses the connected repository at
  `plugins/v-deploy`. Compare the portal revision with the workflow summary before submitting.
  The Claude ZIP is a snapshot for review.

A package build does not submit to either portal or attest that the tools were exercised.
Keep account credentials and reviewer logins out of Git and Actions.

# V for AI agents

Put an app or website your AI built online. The plugin adds:

- **V's MCP server** (`https://buildonv.com/mcp`): deploy, status, logs, secrets, rollback, custom domains.
- **Two skills:** `v-deploy` (deploy and manage an app) and `v-migrate` (move an existing site to V).
  Their guides are files inside the plugin; the plugin does not load instructions from a website.

## Install in Claude Code

```
/plugin install v-deploy --marketplace v60ai/v-agents
```

## Try it

Ask your agent: *"Put this website online with V."* You approve the sign-in in your browser before
anything is deployed to your account.

## What it runs, sends and fetches

The plugin has no hooks or scripts of its own and installs nothing. When a task needs it, the agent runs the
shell commands shown in the skill guides (`curl`, `jq`, `tar`, `git`, and `python3` or `node` for a proof of
work) or calls V's MCP server. A sign-in token is kept in `~/.config/volo/` with mode 600.

The files of the app you ask to deploy, and the settings you ask to store, go to buildonv.com. Starter site
files are downloaded from buildonv.com only when you ask for a starter. A move to V may, with your yes, use
your DNS provider's API and your old host's tools.

Payments are always made by a person on a Stripe page. See the [privacy policy](https://buildonv.com/privacy/)
and [terms](https://buildonv.com/terms/).

Prices: <https://buildonv.com/pricing/>. Help: <info@buildonv.com>.

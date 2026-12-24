# V for AI agents

Put an app or website your AI built online. The plugin adds:

- **V's MCP server** (`https://buildonv.com/mcp/claude`): deploy, status, logs, secrets, rollback, custom domains.
- **A V account is required:** you sign in before anything is put online.
- **Two skills:** `v-deploy` (deploy and manage an app) and `v-migrate` (move an existing site to V).
  Their guides are files inside the plugin; the plugin does not load instructions from a website.
  Databases, data imports and uploads over 8 MB are not covered by the plugin.

## Install in Claude Code

```
/plugin install v-deploy --marketplace v60ai/v-agents
```

## Try it

Ask your agent: *"Put this website online with V."* You approve the sign-in in your browser before
anything is deployed to your account.

## What it runs, sends and fetches

The plugin has no hooks or scripts, installs nothing and reads no saved credential. Its skills use the tools
of V's MCP server. Claude Code handles the sign-in: you approve it in your browser.

The files of the app you ask to deploy, and the settings you ask to store, go to buildonv.com.

Payments are always made by a person on a Stripe page. See the [privacy policy](https://buildonv.com/privacy/)
and [terms](https://buildonv.com/terms/).

Prices: <https://buildonv.com/pricing/>. Help: <info@buildonv.com>.

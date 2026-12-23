# buildonv

Put a Docker app or a static website online with [V](https://buildonv.com), hosting for apps your AI built.
No account is needed to start. No dependencies, no install scripts, Node 20 or newer.

```bash
npx buildonv deploy .
```

The folder needs an `index.html` (static site) or a `Dockerfile` that exposes one port. The command prints
the live address and, once, a claim link. The app is deleted after 60 minutes unless a person opens the
claim link and signs in. AI agents: give the claim link to your user and never open it.

| Command | What it does |
|---|---|
| `buildonv deploy .` | Deploys the folder |
| `buildonv redeploy` | Updates the same app |
| `buildonv status --wait` | Waits until the app is live or failed |

`--dry-run` shows what would be sent, `--json` prints one JSON document, `--help` lists every option.

`.git`, `node_modules`, `.env` files and common key files are left out. A secret under another name is not
recognised, so check the `--dry-run` list first.

- For agents: [skill.md](https://buildonv.com/skill.md), [llms.txt](https://buildonv.com/llms.txt),
  MCP server `https://buildonv.com/mcp`
- [Pricing](https://buildonv.com/pricing/), [terms](https://buildonv.com/terms/),
  [privacy](https://buildonv.com/privacy/)
- Source: [github.com/v60ai/v-agents](https://github.com/v60ai/v-agents). Licence: MIT.

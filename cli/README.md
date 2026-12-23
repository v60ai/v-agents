# buildonv

Deploy a Dockerised app or a static site to [V](https://buildonv.com) without an account. No
dependencies, no install scripts, Node 20 or newer.

Up: [web](../README.md)

| Entry                | Contents                                   |
| -------------------- | ------------------------------------------ |
| `package.json`       | The npm package: one command, `buildonv`   |
| `bin.mjs`            | Checks the Node version, then runs the CLI |
| [lib](lib/README.md) | The code                                   |

## Run it

The site serves this package as a tarball (`scripts/cli-pack.mjs` makes it at build time):

```bash
npx --yes --allow-remote=root https://buildonv.com/cli/buildonv-0.2.0.tgz deploy .
```

Without npx:

```bash
d=$(mktemp -d) && curl -fsSL https://buildonv.com/cli/v.tgz | tar -xz -C "$d" && node "$d/package/bin.mjs" deploy .
```

`--help` lists the commands (`deploy`, `redeploy`, `status`), options and exit codes.

## What it promises

- `live` is printed only after the app answers over verified HTTPS.
- A first deploy is sent again only when the server surely made nothing; otherwise it says
  `deploy_outcome_unknown` and stops. The server does not yet read `Idempotency-Key` on
  `POST /v1/deploy`.
- The app token is saved with mode 0600 and never printed (Windows ignores the mode).
- The claim link is printed once. A copy stays in the same 0600 file.
- `.git`, `node_modules` (also when it is a link), `.env` files, common key and secret files and
  agent settings (`.mcp.json`, `.codex/`) are left out. Certificates, `.npmrc` and `.yarnrc.yml` are
  left out only when they hold a private key or a written-out token. Public certificates and SQLite
  databases are sent. A secret under another name is not recognised. The full list is the `v` CLI's
  ([its README](../../../../backend/bins/cli/README.md)).
- If the Dockerfile (`COPY`, `ADD`) or the Compose file the server would read (`env_file`) names a
  left out path, nothing is sent (`left_out_but_needed`) and the message says what to do.
- A file that `.gitignore` names is not sent unless `--include` names it: the deploy is refused
  (`gitignored_file`). `dist`, `build`, `out` and `public` folders are sent. Caches and known
  generated or editor files (`next-env.d.ts`, `*.tsbuildinfo`, `.vercel`, `.turbo`, `.idea`,
  `.vscode` and the like) are left out without a refusal.
- `--dry-run` exits with the refusal's code when the real run would refuse for something it can see
  on this machine (`.gitignore` names a file, the folder already has an app, no saved app to
  redeploy). It does not ask the server, so limits and switches are not checked.
- With `--json`, `deploy` and `redeploy` list what was left out, in the result and in the error:
  `skipped` (the first 50, each `path` and `reason`) and `skipped_total`.
- It reaches the server directly: `HTTPS_PROXY` is not read by Node before version 24.

Raise `version` in `package.json` on every change, and add it to `PUBLISHED` in
`scripts/cli-pack.mjs`: `npx` caches by address. Earlier addresses serve the current package. How to
publish is in [cli-download](../../../../docs/agents/cli-download.md).

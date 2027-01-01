# buildonv code

Up: [buildonv](../README.md)

| File            | Contents                                                          |
| --------------- | ----------------------------------------------------------------- |
| `main.mjs`      | Runs a command, prints the result or error, handles signals       |
| `commands.mjs`  | Sends a command to a project or to the no-account flow            |
| `auth.mjs`      | `login` (device login) and `logout`                               |
| `token.mjs`     | The account's token file and `VOLO_TOKEN`                         |
| `project.mjs`   | `deploy` and `status` for a project of the account                |
| `account.mjs`   | The signed-in calls: projects, upload, deployments                |
| `args.mjs`      | The command line and the help text                                |
| `deploy.mjs`    | `deploy`, `redeploy`, `status` without an account                 |
| `dry-run.mjs`   | `--dry-run`: what would be sent, and the refusal, with no network |
| `api.mjs`       | The no-account calls and when each may be repeated                |
| `http.mjs`      | One request (multipart upload, no redirects) and the HTTPS probe  |
| `wait.mjs`      | Polls the status, then checks HTTPS before saying live            |
| `pow.mjs`       | The proof of work, at most 26 bits                                |
| `pack.mjs`      | Makes the temporary `.tar.gz`                                     |
| `walk.mjs`      | Lists the files, with the server's limits and name rules          |
| `ignore.mjs`    | Default exclusions and `.voloignore`                              |
| `content.mjs`   | Files judged by what they hold (keys, registry tokens)            |
| `refs.mjs`      | Stops when the Dockerfile or Compose file names a left out file   |
| `gitignore.mjs` | What git ignores, so it is not sent by accident                   |
| `tar.mjs`       | The tar writer, also used by `../../scripts/cli-pack.mjs`         |
| `state.mjs`     | The saved apps and remembered projects (`buildonv.json`)          |
| `agent.mjs`     | The version and the User-Agent that names the AI agent            |
| `errors.mjs`    | Errors and exit codes, the same as the `v` CLI                    |

The rules mirror `backend/bins/cli` and `backend/modules/deployments/core/src/archive`; change them
together. The `.gitignore` check here is stricter than the `v` CLI's, which has none.

# Build a site on V from an agent chat

You (an AI agent: ChatGPT agent mode, Codex, Claude Code, any tool that can run `curl`) can put a site live on V with the owner's email and a yes. No install. (V's MCP server `https://buildonv.com/mcp` does not cover this build flow yet: use these calls.) The base address is `https://buildonv.com`. Never print the token. Every error is JSON `{"error":{"code","message","fix","request_id"}}`: read `fix`.

## The flow

**1. Ask for the code.** Ask the owner for their email address and a name for the site.

```
curl -sS -X POST https://buildonv.com/v1/builds/sign-in -H 'Content-Type: application/json' \
  -d '{"email":"owner@example.com","project_name":"my-site"}'
```

`202 {"request_id":"...","expires_in":600}`. V emails the owner a six-digit code. (An existing project: send `"project_id":"prj_..."` instead of `project_name`.)

Optional in the same body: `"agent"` (which agent you are, for example `chatgpt`) and `"found_via"` (`ai_agent`, `search`, `social`, `friend`, `article`, `directory` or `other`). Never put personal data in them.

**2. The owner pastes the code to you.** Then:

```
curl -sS -X POST https://buildonv.com/v1/builds/sign-in/verify -H 'Content-Type: application/json' \
  -d '{"request_id":"<request_id>","code":"123456"}'
```

`200 {"access_token":"volo_tok_...","token_type":"Bearer","expires_in":...,"project_id":"prj_..."}`. Keep both values. The token works for this one project, only in the header `Authorization: Bearer <token>` (never in the address). The code works once; 5 wrong tries lock the request.

```
T="<access_token>"; P="<project_id>"; H="Authorization: Bearer $T"
```

**3. Start from a template** (free: `clinic`, `coffee-shop`, `pharmacy`; `GET /v1/builds/templates` lists them, no token):

```
curl -sS -X POST https://buildonv.com/v1/projects/$P/builds/files/from-template -H "$H" \
  -H 'Content-Type: application/json' -d '{"slug":"coffee-shop"}'
```

`200 {"template":"coffee-shop","files":3,"bytes":...,"replaced":0,"next":{...}}`. Every answer has a `next` field with the call to make next.

**4. Edit the texts.** List, read, write:

```
curl -sS "https://buildonv.com/v1/projects/$P/builds/files" -H "$H"
curl -sS "https://buildonv.com/v1/projects/$P/builds/file?path=index.html" -H "$H"
curl -sS -X PUT "https://buildonv.com/v1/projects/$P/builds/file?path=index.html" -H "$H" --data-binary @index.html
```

List answer: `{"files":[{"path","size","modified_at"}],"file_count","bytes_used","bytes_cap","next"}`. The PUT body is the raw file. Read the file, change the texts the owner asked for, send the whole file back. More files at once: `POST .../builds/archive` with a raw `.tar.gz` body. Limits: 1 GB in all, 10 MB a call.

**5. Look at the private preview.**

```
curl -sS "https://buildonv.com/v1/projects/$P/builds/preview" -H "$H"
```

`200 {"project_id","preview_host","open_url","site_root","ready":true,"reason":null,"file_count","live_url":null,"deploy_price_credits":0,"next":{...}}`. If `ready` is false, read `reason` and `reason_text` (see the errors below).

**6. Show `open_url` to the owner and wait for their yes.** The owner opens it, signs in to V if asked, sees the site on a private address (only a signed-in team member who may deploy can see it) and can press Deploy there too. Never deploy without the owner's yes in the chat or on that page.

**7. Deploy.** Always send an `Idempotency-Key` (a retry with the same key never deploys twice):

```
curl -sS -X POST https://buildonv.com/v1/projects/$P/builds/deploy -H "$H" \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $(uuidgen)" -d '{"confirm":true}'
```

`202 {"deployment_id","state":"queued","url":"https://....buildonv.com","site_root","files","bytes","next":{...}}`. The `url` is the live address; it answers within a minute or so. Tell the owner the address. The files stay in the build volume for edits; the live site is never touched by deleting them.

## Errors and fixes

| Code                                                                                                                                      | Meaning and fix                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401 `token_invalid`                                                                                                                       | No token, the token is in the address or sent with a cookie, expired or revoked. Send it only as `Authorization: Bearer`; sign in again (step 1).                                                                                                                                                              |
| 403 `forbidden`                                                                                                                           | Not a build token, or the owner's role is below Developer. Ask the owner.                                                                                                                                                                                                                                      |
| 403 `email_domain_blocked`                                                                                                                | That email domain cannot sign in. Ask for another address.                                                                                                                                                                                                                                                     |
| 400 `confirm_required`                                                                                                                    | The deploy body must be exactly `{"confirm":true}`, and only after the owner said yes.                                                                                                                                                                                                                         |
| 404 `no_build_files`                                                                                                                      | The volume is empty. Do step 3 or 4.                                                                                                                                                                                                                                                                           |
| 404 `template_not_found`                                                                                                                  | Wrong slug. `GET /v1/builds/templates`.                                                                                                                                                                                                                                                                        |
| 409 `build_files_exist`                                                                                                                   | The volume already has files. Send `"replace":true` to overwrite same-named files, or edit with PUT.                                                                                                                                                                                                           |
| 409 `build_running`                                                                                                                       | A build is running on the files (`run_id` is in the error). Wait; `GET .../builds/runs/<run_id>`.                                                                                                                                                                                                              |
| 409 `builds_disabled`                                                                                                                     | Install and build runs (`POST .../builds/runs`) are off until the owner of V turns builds on. A site of plain HTML, CSS and JS needs no run: skip it.                                                                                                                                                          |
| 422 `build_not_deployable`                                                                                                                | The files are not a static site: `index.html` must be in the root (or in `dist`, `build`, `public` or `out` when there is no `package.json`; with one only `dist`, `build` or `out` count), and there must be no `Dockerfile`. Fix the files.                                                                  |
| 422 `build_miner_detected`                                                                                                                | A file looks like a crypto miner and is refused. Remove it.                                                                                                                                                                                                                                                    |
| 413 `build_snapshot_too_large`                                                                                                            | Too many or too large files. Delete some (`DELETE .../builds/files?prefix=...`).                                                                                                                                                                                                                               |
| 402 `credits_required`                                                                                                                    | The team has too few credits (`balance` and `price` are in the error). When something needs payment: make the link, send it to your user, poll, continue. A build token cannot make the link: use an agent token ([billing.md](billing.md)), or send the owner `https://buildonv.com/billing`. |
| 429 `deploy_limit_team`                                                                                                                   | Too many deploys this hour. Wait `Retry-After` seconds.                                                                                                                                                                                                                                                        |
| 429 `build_server_busy`, 503 `build_busy`, `build_files_unavailable`, `build_project_recovering`, `deploys_unavailable`, `deploys_paused` | Not now. Wait `Retry-After` seconds and send the same call again.                                                                                                                                                                                                                                              |
| 409 `project_not_deployable`, `stopped_by_admin`                                                                                          | The project is deleted, paused or stopped by V. Tell the owner.                                                                                                                                                                                                                                                |

## Builds with npm or pip (optional)

Only if the files need a build (`package.json` with `scripts.build`, `requirements.txt`): `POST .../builds/runs {"action":"install"}` then `{"action":"build"}` with an `Idempotency-Key`; poll `GET .../builds/runs/<run_id>` until `state` is `succeeded`, `failed` or `stopped` (read `log`, `stop_reason`). A run costs 1 credit per 10 minutes of container time and stops when the balance is short, nothing for idle files. While the owner of V has builds off, the answer is 409 `builds_disabled`. A deploy of a build output also needs the static layout above.

## The same with the CLI

`v` reads the token from `$VOLO_BUILD_TOKEN` only (`export VOLO_BUILD_TOKEN=...`); add `--json` for the API's document.

```
v builds templates                              # list; `v builds templates coffee-shop` shows one
v builds from-template coffee-shop --project $P
v builds run install --project $P --wait       # install or build (409 builds_disabled while off)
v builds runs --project $P [RUN_ID]
v builds stop RUN_ID --project $P
v builds preview --project $P                   # prints open_url: show it to the owner
v builds deploy --project $P --yes              # only after the owner said yes
```

Files are edited with the REST calls above. Files nobody read or wrote for 2 days are deleted; the owner gets one email about a day before. Reading or writing a file keeps them.

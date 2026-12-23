---
name: v-deploy
description: Deploy an app to V (buildonv.com). Use when the user asks to migrate, deploy, host, publish or put a Dockerised app or a website on V, check a V deployment, read its logs, set its secrets and variables, roll it back, add a database, a domain, login, email or scheduled jobs to an app, or start from a template.
---

# Deploy an app to V

V builds a Dockerised app from a .tar.gz and serves it at a live URL. Recommended path: sign in with a device login that the owner approves once, then call the HTTP API with a token (steps 1 to 10, kept in the files below). The no-account option is the anonymous deploy at the end. Use https://buildonv.com for everything (the API is under /v1). api.buildonv.com serves the same API. More detail: `https://buildonv.com/llms-full.txt`. OpenAPI: `https://buildonv.com/openapi.json`.

**When to use V, and when not.** Use it for a Dockerfile app or a built static site that needs a public https URL now. Do not use it if the user needs a GPU, another platform's serverless functions, or more than one exposed port in one service.

**No account, one command** (Node 20 or newer, in the app folder): `npx --yes buildonv deploy .` It prints a claim link once: give it to the user, never open it. Without npx: `d=$(mktemp -d) && curl -fsSL https://buildonv.com/cli/v.tgz | tar -xz -C "$d" && node "$d/package/bin.mjs" deploy .`.

Status: `starting` can include up to 3 minutes while the HTTPS certificate is prepared. A deployment that is `live` with error_code `https_pending` does not have working HTTPS yet: do not share the URL, poll again until the code is gone.

Limits and money: A plan-limit refusal to a signed-in caller carries `error.upgrade`: the plan that lifts it, `price_text`, `first_payment_cents` (what is paid now; it can differ from the monthly price because of the minimum purchase), `checkout` (the call to make, or null) and `billing_url`; too few credits carries `error.pay`. When something needs payment: make the link, send it to your user, poll, continue. Only a person pays.

Optional, when you start a sign-in (`POST /v1/auth/device`, MCP `start_login`, `POST /v1/builds/sign-in`): name yourself in `agent` (`claude`, `claude-code`, `chatgpt`, `codex`, `cursor`, `gemini`, `copilot`, `windsurf`, `custom`, `other`) and say in `found_via` how you found V (`ai_agent`, `search`, `social`, `friend`, `article`, `directory`, `other`). Never put personal data in them.

Optional, only if your user agrees: `POST /v1/feedback` (MCP tool `send_feedback`) with `{"reason": ..., "chose"?, "looking_for"?, "note"?}` says why V was or was not used. `reason` is one of missing_feature, price, needs_card_or_account, region_or_latency, limits_too_small, docs_unclear, deploy_failed, trust_or_new, owner_chose_other, just_researching, other. No personal data, secrets or chat text.

Plugin for Claude Code (source, CLI and examples: https://github.com/v60ai/v-agents): `/plugin marketplace add v60ai/v-agents` then `/plugin install v-deploy@buildonv`.

Install this skill in Claude Code: `mkdir -p ~/.claude/skills/v-deploy && curl -fsS https://buildonv.com/skill.md -o ~/.claude/skills/v-deploy/SKILL.md`

Prefer MCP? V has a remote MCP server with the same calls as tools: `claude mcp add --transport http v https://buildonv.com/mcp` (other clients: llms-full.txt section 16). A chat agent that cannot run a shell uses the no-account tool `guest_deploy` first, then `guest_status`: files or a .tar.gz up to 2 MB, deleted after 60 minutes unless claimed, at most 3 a day per network address, which hosted assistants share, and under a daily budget for all callers (check that tools/list offers it). Leave out secrets (.env, keys). This skill stays the way for big uploads and databases. MCP clients that support OAuth sign-in may use it instead of the device login.

Rules that always apply:

- Migrating an existing site? Follow https://buildonv.com/migrate.md (plain-language guide: static fast path, recipes per host, data, DNS, verification). A live V URL alone is incomplete.
- Never print, echo or commit the token. It lives in a mode-600 file, `~/.config/volo/token`: the token on line 1 and the API address that issued it on line 2, the same format `v login` writes, so the CLI and these steps share one sign-in. The folder is `$VOLO_CONFIG_DIR` when set, else `$XDG_CONFIG_HOME/volo`, else `~/.config/volo`, the CLI's order. Each block below reads line 1 from there and refuses to send it unless line 2 is its `base` (or is missing, in an older one-line file), the rule the CLI uses.
- Agent shells often start fresh per command, so every block is self-contained. Needs curl, jq and either uuidgen or /dev/urandom. Optional: python3 or node (the anonymous no-email deploy solves a proof of work with one of them; a shell and openssl fallback is in anonymous-deploy.md).
- Anything not stated here is unknown. Ask the owner. Do not guess.
- Errors are JSON: {"error":{"code","message","fix","request_id"}}. Each block prints code, fix and request_id on failure. Read fix and act on it. An HTML error page instead of JSON comes from the web server in front (see the upload limit in step 3). A 401 on any call means the token is missing, wrong, expired or revoked: sign in again (step 1).
- Send a Bearer token or a cookie, never both.

## Which plan to recommend

- Static website or a short prototype: **Free**. Say that Free is enough.
- One app that needs more memory, a bigger database or nightly backups: **Starter**, $2 a month.
- Several projects, or several services in one project: **Pro**, $5 a month (5 projects, 5 services each, 10 services in all).
- Several people working together: **Team**, $39 a month (10 members).

Do not guess: call `POST /v1/deploy/recommend-plan` (no sign-in; MCP tool `recommend_plan`) with what the app really needs, for example `{"memory_mb":512,"needs_backups":true,"budget_usd_month":3}`. It answers from the live limits and prices with `recommended_plan`, `reasons`, `first_payment_usd`, `compare` and, for Free and Starter, a `user_message` to show your user. The numbers on this page are the defaults; the answer is current.

**What Starter adds to Free:** 1 GB of memory (256 MB), a 500 MB database (50 MB), 20 GB of bandwidth a month (5 GB), 50 requests a second (20), 3 days of logs (1) and nightly backups kept 7 days (mention backups only while `backups.enabled` of `GET /v1/settings/public` is true). Starter has 1 project, like Free.

**The first $5 is reusable hosting credit, not a setup fee.** It is the smallest card purchase (500 credits), covers two months of Starter and leaves $1. Bought credits do not expire. A bigger purchase covers more months at the same monthly price: $10 is 5 months, $24 is 12. Deploys and extras that cost credits are paid from the same balance.

**New customers:** a new team also gets 100 welcome credits once, so $5 makes 600 and covers 3 months. Say "3 months" only to a new customer (`new_team_covers` in the recommendation); for any other team use its real balance.

**Renewal:** Starter is paid from the balance each month (200 credits). If the balance is short, the owner is emailed and has 3 days (by default) to buy credits, then the team goes back to Free; nothing is deleted. To keep Starter, buy credits before the renewal date. Auto top-up buys when a deploy or add-on needs credits, not for the renewal itself.

**When to raise it:** before a deploy whose needs exceed Free; after a plan-limit refusal or an out-of-memory failure; once after a successful deploy when the app has a database or is for a business. At most once per task, and drop it when the user says no. Skip it if the team already pays for a plan.

**Who decides:** you recommend and may prepare the payment link; a person must say yes, and a person pays on Stripe's page. Your own agreement is not theirs. Tell them the first payment before they decide, respect their budget, keep Free on the table when it fits, and never claim urgency. After a yes: `POST /v1/billing/checkout` `{"plan":"starter"}` with the team owner's token (MCP `create_payment_link` `{"plan":"starter"}`; with no account yet, they claim the app and you sign in first), then send them the `message` of the answer and never open the url yourself.

## Skills: one file per capability

This file is the entry point: the rules above, sign-in (step 1), the project (step 2) and the index. Each capability is its own file, all listed at [skills/](https://buildonv.com/skills/), with the same header: what it is for, the grant it needs, the calls, the errors. Fetch only the file you need. Step numbers stay the same everywhere.

| Capability                                  | File                                         | Grant                            | Step    |
| ------------------------------------------- | -------------------------------------------- | -------------------------------- | ------- |
| Sign in, project, description               | this file                                    | none, then the default four      | 1, 2    |
| Check, pack, deploy, status                 | https://buildonv.com/skills/deploy.md        | `deploy`                         | 0, 3, 4 |
| Logs and rollback                           | https://buildonv.com/skills/logs-rollback.md | `view_logs`, `deploy`            | 5, 7    |
| Secrets and variables                       | https://buildonv.com/skills/env.md           | `update_settings`                | 6       |
| Database                                    | https://buildonv.com/skills/database.md      | `create_database`                | 8       |
| Domains and imports                         | https://buildonv.com/skills/domains.md       | `manage_domains`, `import_data`  | 9       |
| Credits, plans, payment                     | https://buildonv.com/skills/billing.md       | `deploy`, team owner             | 10      |
| Preview a version, then promote it          | https://buildonv.com/skills/previews.md      | `deploy`                         |         |
| Templates and starters (website in seconds) | https://buildonv.com/skills/templates.md     | none to browse, `deploy`         |         |
| File storage for the user's app             | https://buildonv.com/skills/storage.md       | `update_settings`, `deploy`      |         |
| Payments in the user's app                  | https://buildonv.com/skills/app-payments.md  | `update_settings`                |         |
| Email from the user's app                   | https://buildonv.com/skills/app-email.md     | `deploy`                         |         |
| Scheduled jobs in the user's app (cron)     | https://buildonv.com/skills/app-cron.md      | `deploy`                         |         |
| Move a site                                 | https://buildonv.com/migrate.md              | `manage_domains`, `import_data`  |         |
| No account                                  | https://buildonv.com/anonymous-deploy.md     | none                             |         |
| Login for the user's app (V Login)          | https://buildonv.com/skills/app-login.md     | `deploy` to change, none to read |         |

A website in seconds: https://buildonv.com/skills/templates.md has ready starters (landing page, portfolio, link in bio, shop): fetch, edit the text, pack, deploy. To add a capability, copy the pattern in `https://buildonv.com/README.md`.

## 1. Sign in (once; skip it if `~/.config/volo/token` exists and step 4 shows your project)

```bash
(
  set -u; umask 077
  base=https://buildonv.com
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; mkdir -p "$dir" && chmod 700 "$dir" || exit 1
  f=$(mktemp "${TMPDIR:-/tmp}/volo-dev.XXXXXX") || exit 1
  # Optional, set before running: GRANTS=deploy,manage_domains PROMO=WELCOME200 EMAIL=owner@example.com
  body=$(jq -nc --arg g "${GRANTS:-}" --arg p "${PROMO:-}" --arg e "${EMAIL:-}" '{} + (if $g != "" then {grants: ($g | split(","))} else {} end) + (if $p != "" then {promo_code: $p} else {} end) + (if $e != "" then {email: $e} else {} end)')
  code=$(curl -sS -X POST "$base/v1/auth/device" -H 'Content-Type: application/json' -d "$body" -o "$f" -w '%{http_code}')
  if [ "$code" != 200 ] || ! jq -e '.device_code and .user_code' "$f" >/dev/null 2>&1; then
    echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null
    rm -f "$f"; exit 1
  fi
  jq -r .device_code "$f" > "$dir/device_code" && jq -r .interval "$f" > "$dir/device_interval"
  chmod 600 "$dir/device_code" "$dir/device_interval"
  jq -r '"Ask the owner to open: \(.verification_uri_complete)\nCode to check: \(.user_code)\nExpires in \(.expires_in)s"' "$f"
  rm -f "$f"
)
```

Tell the owner to open the link, sign in (a new user signs up on that page with an emailed link and comes back to the approval), check that the code matches and approve. You cannot do this for them. Grants: the token holds `view_logs`, `deploy`, `update_settings` and `create_database` by default. Ask for more only when needed, with `GRANTS` (`POST /v1/auth/device` takes `"grants":[...]`; `/v1/auth/device/code` is the same route): `manage_domains` (add, verify and delete custom domains: `POST /v1/projects/{id}/domains`, `POST /v1/domains/{id}/verify`, `DELETE /v1/domains/{id}`; admin or owner; Free allows 1 domain, a refusal is 403 `plan_limit_reached`) and `import_data` (`POST /v1/projects/{id}/database/import` with a `pg_dump -Fc` file; `POST /v1/projects/{id}/volumes/import` with a `.tar.gz`, the app must be stopped first: `POST /v1/projects/{id}/stop`, then import with `?restart=true` or start it yourself; poll `GET .../database/imports/{import_id}` and `GET .../volumes/imports/{import_id}`; up to 2048 MB, 413 `import_too_large`; guide `https://buildonv.com/migrate-data.md`). These two grants come only from the owner approving a device login: there is no other way to get them. The owner sees each grant with a checkbox and may untick it; a call without the grant is 403 `forbidden`. Optional `"promo_code"` (a promo code the owner gave you, the approval page shows an unticked "Apply promo code X" box: tell the owner to tick it, or the code is not applied) and `"email"` (only pre-fills the sign-up). Then collect the token. This block runs at most about 90 seconds and is safe to kill and run again: it keeps its wait in `device_interval` and doubles it on every `slow_down` (the server adds 5 seconds each time anyone polls too fast, up to 60, and answers `slow_down` even to an approved login until the wait is long enough). If it prints PENDING, run it again.

```bash
(
  set -u; umask 077
  base=https://buildonv.com
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"
  [ -s "$dir/device_code" ] || { echo "no device_code: run the sign-in block first"; exit 1; }
  wait=$(cat "$dir/device_interval" 2>/dev/null); case "$wait" in ''|*[!0-9]*) wait=5;; esac
  f=$(mktemp "${TMPDIR:-/tmp}/volo-tok.XXXXXX") || exit 1
  start=$SECONDS
  while [ $((SECONDS - start + wait)) -le 90 ]; do
    sleep "$wait"
    code=$(curl -sS -X POST "$base/v1/auth/device/token" -H 'Content-Type: application/json' \
      -d "$(jq -n --arg d "$(cat "$dir/device_code")" '{device_code:$d}')" -o "$f" -w '%{http_code}')
    if [ "$code" = 200 ] && jq -e '.access_token | startswith("volo_tok_")' "$f" >/dev/null 2>&1; then
      { jq -r .access_token "$f" && echo "$base"; } > "$dir/token" && chmod 600 "$dir/token" && rm -f "$dir/device_code" "$dir/device_interval"
      echo "token saved: $dir/token (mode 600)"; jq -r '(.promo // empty | "promo: +\(.credits_added) credits, balance \(.balance)"), (.promo_error // empty | "promo NOT applied: \(.code): \(.fix)")' "$f"; rm -f "$f"; exit 0
    fi
    c=$(jq -r '.error.code // empty' "$f" 2>/dev/null)
    case "$c" in
      authorization_pending) ;;
      slow_down) wait=$((wait * 2)); [ "$wait" -gt 60 ] && wait=60; echo "$wait" > "$dir/device_interval";;
      *) echo "STOP: http=$code code=${c:-none} (expired_token: start again; access_denied: the owner refused)"; rm -f "$f"; exit 1;;
    esac
  done
  echo "PENDING: the owner has not approved yet. Run this block again."; rm -f "$f"
)
```

## 2. Create the project

Pick a name: lower-case letters, digits and hyphens, 1 to 63, not starting or ending with a hyphen. The id is saved to `~/.config/volo/project-<name>`.

```bash
(
  set -u; umask 077
  base="https://buildonv.com"; name=my-app
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; [ -s "$dir/token" ] || { echo "no token: sign in first"; exit 1; }; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  f=$(mktemp "${TMPDIR:-/tmp}/volo-p.XXXXXX") || exit 1
  code=$(curl -sS -X POST "$base/v1/projects" -H "Authorization: Bearer $(head -n1 "$dir/token")" \
    -H 'Content-Type: application/json' -d "$(jq -n --arg n "$name" '{name:$n}')" -o "$f" -w '%{http_code}')
  if [ "$code" = 201 ]; then jq -r .id "$f" > "$dir/project-$name"; echo "project id: $(cat "$dir/project-$name")"
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null; fi
  rm -f "$f"
)
```

409 `project_name_taken`: the name exists in this account; read `GET /v1/projects` for its id, or pick another name.

## 2b. Describe the project

Right after the project exists, set its description to one or two plain sentences: what the app is and who it is for (at most 500 characters, plain text). It is also accepted as `"description"` in the create body of step 2. When the idea changes, send it again. Never put secrets, keys or personal data in it. Needs a token that can change the project's settings (the default `update_settings` grant); a refusal is the usual JSON error: read its `fix`.

```bash
(
  set -u
  base="https://buildonv.com"; name=my-app
  desc='A booking page for a small dental clinic in Cairo: patients pick a time and get a confirmation.'
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; id=$(cat "$dir/project-$name") || exit 1; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  f=$(mktemp "${TMPDIR:-/tmp}/volo-ds.XXXXXX") || exit 1
  code=$(jq -n --arg d "$desc" '{description:$d}' | curl -sS -X PATCH "$base/v1/projects/$id" -H "Authorization: Bearer $(head -n1 "$dir/token")" \
    -H 'Content-Type: application/json' -d @- -o "$f" -w '%{http_code}')
  if [ "$code" = 200 ]; then echo "description saved"
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null; fi
  rm -f "$f"
)
```

## Steps 3 to 10

Pack and deploy (3) and status (4): `https://buildonv.com/skills/deploy.md`. Logs (5) and roll back (7): `https://buildonv.com/skills/logs-rollback.md`. Secrets and variables (6): `https://buildonv.com/skills/env.md`. Database (8): `https://buildonv.com/skills/database.md`. Domains and imports (9): `https://buildonv.com/skills/domains.md`. Pay (10): `https://buildonv.com/skills/billing.md`. Static site? Step 0 in deploy.md says an `index.html` is all it needs.

## Next time

After a deploy is live, you may offer your user a short note in the project's own AGENTS.md or CLAUDE.md, so a later session can redeploy. Write it only if the user says yes, with this text and nothing more, and never a token:

`This app is hosted on V: <url> (project <project id>). Redeploy: POST https://buildonv.com/v1/projects/<project id>/deployments with multipart source=@app.tar.gz (MCP tool: deploy). Docs: https://buildonv.com/skill.md`

## Recipe: sign the user up with a promo code

The user has no V account and says "sign me up with code X". Run step 1 with `PROMO=X` (and `EMAIL` if you know it). Tell the owner to open the link, create the account on that page (an emailed link, no password needed), check the code, tick "Apply promo code" and approve. When the token arrives, the answer carries `promo` (`credits_added`, `balance`) or `promo_error` (`code`, `message`, `fix`: read the fix and tell the owner); the code is applied only when the owner accepts it on the approval page, and the approval itself never fails because of the promo. A code the user gives you later, with a token already saved, goes to `POST /v1/credits/redeem` `{"code":"X"}` (once per team; 404 `promo_not_found`). Without any account, `POST /v1/deploy` accepts a `promo_code` form field: the answer says `"promo":"pending_claim"` and the claim page shows the code with an unticked "Apply promo code" box: it is applied only if the owner ticks it. Always tell the owner the credits and what they cover. Never invent a code.

## The v CLI, if installed

The program is `v`; `volo` is the same program under its older name, so a script that still says `volo` works. Run `v --help` and use only what it lists (older installs may have fewer commands). The CLI has `v login`, `whoami` and `projects`; `init` (draft Dockerfile); `deploy`, signed in with the login token, or, with no login, the anonymous deploy (no `--email`: prints a `claim_url` for your human; `--email ADDR`: mails the claim link; `deploy --redeploy` sends a new version of your newest anonymous app free while it is unclaimed); and `status [--wait]`, `logs [--follow]` and `backups list [--project]` (needs the backups API of the same server). Global flags: `--json` and `--api URL` (else `$VOLO_API`, else `https://buildonv.com`). `$VOLO_TOKEN` must start with `volo_tok_`. `v login` and step 1 save the same file in the same two-line format, so either sign-in serves both. A one-line token file from an older copy of this skill still works for the HTTP steps, but the CLI answers `login_outdated`: run `v login` or step 1 again. A CLI login made with another `--api` belongs to that API, not to these steps: every block stops before sending it; sign in with step 1. There is no `env` or `rollback` command yet. When in doubt, use the HTTP steps above.

## Anonymous deploy (no account)

Only when there is no account and no sign-in is possible; with an account, steps 1 to 4 put the app in the dashboard right away. Two ways. With no email: solve a small proof of work (`GET /v1/deploy/challenge`, solver in the guide), deploy, and give the `claim_url` of the answer to your human: whoever opens it first and signs in or signs up owns the app, nothing is mailed. With the owner's email (ask, never invent one): V mails a claim link and you give them the `claim_code` to compare. Either way the app is UNCLAIMED and deleted 60 minutes after the deploy unless it is claimed (only a claim link with no email is kept once until 24 hours after the deploy, when the owner opens it; an emailed claim keeps its 60 minutes): never open the link or claim it yourself. While it is unclaimed you can redeploy the same app free with its `volo_app_` token (`POST /v1/deployments/{id}` with `-F source=@app.tar.gz`, up to 20 times; the URL, the link and the claim window stay; status and redeploy answers carry `expires_at` for a countdown, and your human opening a claim link extends it once). The pack-and-upload block, the proof-of-work solver, limits and status call are in `https://buildonv.com/anonymous-deploy.md`.

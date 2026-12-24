# Move the database and files to V

Part of [Move a website to V](move.md). Only for a site that has a database or uploaded files.
You need a token with the grants `create_database` and `import_data` (ask for them at sign-in; the owner can approve them on the device page) and the role admin or owner.
V supports Postgres. Send the old data with the import routes below. There is no other way to load a dump, and you never get the database password.

Keep every database address and password out of the chat and out of logs: put the address in an environment variable (`export SRC_URL=...`) read from where the owner keeps it, and never print it.

## 1. Create the V database

`POST /v1/projects/{id}/database` (no body). Then `GET` the same route until `provisioned` is true and `state` and `desired` are both `running` (usually under a minute).
409 `database_exists` is fine: read it, never reset it. Deploy again afterwards so the app gets `DATABASE_URL` (do not set your own `DATABASE_URL`).

## 2. Get a dump from the old host

You need a file made with `pg_dump -Fc` (custom format). A plain `.sql` file is refused with 415 `use_custom_format`.
Install the PostgreSQL client tools if they are missing (`pg_dump` should be the same major version as the old server or newer). Work in a private folder and delete the dump at the end.

| Old host         | How to get the dump                                                                                                                                                                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Heroku           | `heroku pg:backups:capture -a APP` then `heroku pg:backups:download -a APP -o site.dump` (the file is already custom format; needs the Heroku CLI logged in by the owner)                                                                                                                       |
| Render           | Database page, Connect, copy the **External** database URL into `SRC_URL`, then `pg_dump -Fc --no-owner --no-acl "$SRC_URL" -f site.dump`                                                                                                                                                       |
| Supabase         | Project Settings, Database, copy the connection string (session pooler or direct) into `SRC_URL`, then `pg_dump -Fc --no-owner --no-acl --schema=public "$SRC_URL" -f site.dump`. Supabase's own `auth` and `storage` schemas are not moved: user accounts and stored files need their own plan |
| Railway          | The Postgres service, Variables, copy `DATABASE_PUBLIC_URL` into `SRC_URL`, then `pg_dump -Fc --no-owner --no-acl "$SRC_URL" -f site.dump`                                                                                                                                                      |
| A plain Postgres | `pg_dump -Fc --no-owner --no-acl "$SRC_URL" -f site.dump` (a URL like `postgres://user:pass@host:5432/dbname`; add `?sslmode=require` if the host needs TLS)                                                                                                                                    |

Check the file: `pg_restore --list site.dump | head` must print a table of contents. Look at the size: it must be under the import limit (2048 MB on `https://buildonv.com`; a Cloudflare-proxied hostname caps bodies at 100 MB, so never use one; over the limit is 413 `import_too_large`: ask the owner whether old logs or history tables can be left out).
Extensions the app needs must exist on V's Postgres; if the import fails on one, the error `fix` says which: tell the owner.

## 3. Rehearse, then import

Import is a rehearsal first: send the dump to the V project's database, open the V address and test. The database starts empty, so `mode=empty` (default) works once. Later runs use `mode=replace`.

```bash
(
  set +x; umask 077
  base="https://buildonv.com"; id=PROJECT_ID; file=site.dump
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"
  api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "Sign in again"; exit 1; }
  printf 'Authorization: Bearer %s\n' "$(head -n1 "$dir/token")" | curl -sS -X POST "$base/v1/projects/$id/database/import?mode=empty" \
    -H @- -H 'Content-Type: application/octet-stream' --data-binary @"$file" -w '\nhttp=%{http_code}\n'
)
```

- Answer `202 {"import_id":"imp_...","state":"running"}`. The restore runs in the background, as the project's own database role, in one transaction: it either fully applies or nothing changes.
- Poll `GET /v1/projects/{id}/database/imports/{import_id}` every 5 to 10 seconds: `{import_id, state: running|done|failed, error: {code,message,fix}|null, tables, started_at, finished_at}`.
  `done` means finished; `failed` means nothing was applied, and `error.fix` says why. Do not retry blindly: fix the cause, then send again.
- Prefer `mode=empty`. `mode=replace` overwrites what is in the project's database and needs the header `X-Confirm: <exact project name>`. V first saves the current data as an automatic free backup and the answer carries `pre_import_backup_id` (restorable through the backups routes; ask the owner, who can restore it). Tell the owner in plain words: "I will replace the data on V with the newer copy. V saves what is there first, so we can go back." Record `pre_import_backup_id`.
- Headers for replace: `X-Confirm: <exact project name>` (wrong name: 409 `confirm_mismatch`); a browser session also sends `X-Step-Up-Password` or `X-Step-Up-Code`, a token does not. Errors: 409 `database_not_empty` (use `mode=replace` on purpose or a new project), 409 `import_running` (one per project: wait), 413 `import_too_large`, 415 `use_custom_format` (the `fix` shows the `pg_dump -Fc` command), 403 `forbidden` (no `import_data` grant: log in again with it), 404 `no_database` (create it first).
- The upload can take minutes for a big file. No HTTP tool that can send a file body? Say so to the owner; there is no other path.

## 4. Check the data

Compare with the old database, at the same moment: the number of rows in each important table, the newest row of a table that grows, and a few real records the owner knows. Then test a write on V
(a test record you delete again). To see the backups of the V database, ask `GET /v1/projects/{id}/backups`.
For the final switch (writes stopped on the old site) take a new dump, import with `mode=replace`, and compare again.

## 5. Files and uploads

User uploads, images in a folder, a SQLite file or other things the app writes belong in `/data` (it survives deploys). Make a `.tar.gz` of them with relative paths only (no links, no absolute paths, no `..`):

```bash
tar czf files.tar.gz -C ./uploads .
```

`POST /v1/projects/{id}/volumes/import` with the raw `.tar.gz` as the body (`Content-Type: application/octet-stream`, grant `import_data`, limit 2048 MB on `https://buildonv.com`, 413 `import_too_large` over it; through a Cloudflare-proxied hostname a body is capped at 100 MB, so use buildonv.com. A bigger set: split it into several `.tar.gz` parts and import them one after another with `mode=merge`).
`?mode=merge` (default: adds and overwrites same names, deletes nothing; prefer it) or `?mode=replace` (empties `/data` first; header `X-Confirm: <exact project name>`; the answer carries `pre_import_snapshot`, the old files saved first, downloadable with `GET /v1/projects/{id}/volumes/imports/{import_id}/snapshot` for 24 hours: tell the owner "V keeps a copy of the current files for a day so we can go back" and download it if you need to undo). The app must be stopped first (otherwise 409 `app_running`): `POST /v1/projects/{id}/stop`, import, then `POST /v1/projects/{id}/start` yourself or pass `?restart=true` and V starts it after a successful import. Other errors: 415 `use_tar_gz`, 422 `unsafe_archive`, 409 `import_running`, 409 `confirm_mismatch`, 413 `import_too_large`.
The answer is `202 {"import_id":"vim_...","state":"running"}` (with `mode=replace` also `pre_import_snapshot`); poll `GET /v1/projects/{id}/volumes/imports/{import_id}` (`state`, `error`, `started_at`, `finished_at`; no `tables`).
Only regular files and folders are accepted, with relative paths, no `..` and no links; a helper checks the whole archive first, caps the number and size of entries, and gives files mode 0644 and folders 0755 owned by the app.
Check: count and total size on both sides, a few downloads of existing files, a new upload, and that they survive a restart. Make sure the app reads them from where you put them (for example `/data/uploads`): set the path through an environment variable or a code change on your branch.
Never put uploads or dumps in the deployment archive, and never expose a public upload route to do the job.

## 6. Other databases: MySQL, MariaDB, SQLite, MongoDB, others

V takes a Postgres dump only. Choose one, and tell the owner which:

- **MySQL, MariaDB, SQLite:** convert to Postgres, for example with `pgloader` (it reads the old database and writes a Postgres database), into a throwaway local Postgres. Then `pg_dump -Fc` that and import it as above.
  The app's SQL and its database library must also work on Postgres: check types, auto-increment IDs (sequences), date and time zones, and case-sensitive text. Rehearse and compare counts before you trust it. If the app is a packaged product (WordPress and similar) that only speaks MySQL, it cannot move: see [the source recipes](migrate-sources.md).
- **MongoDB, DynamoDB, Firebase and other non-relational stores:** there is no automatic conversion. Either the owner agrees to a rewrite to Postgres (a bigger job: scope it first), or the data stays at its current provider while the app moves, and the app connects to it from V. If neither is acceptable, stop and say honestly that this site cannot move yet. Do not claim a database move that did not happen.
- **A service the owner wants to keep (hosted database, Firebase):** document it, test that V can reach it, and report the move as "app moved, database stayed".

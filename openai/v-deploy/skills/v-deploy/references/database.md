# Database

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: give the project a Postgres database (`DATABASE_URL`)
- Grant: `create_database` (in the default four)
- Calls: `POST` and `GET /v1/projects/{id}/database`
- Errors: `409 database_exists`, `404 no_database`, `503 databases_unavailable`
- Before this: Sign in once with step 1 of [start.md](start.md). The token file, the `base` check and the error format are the same as there.

## 8. Database (optional)

The device token has the `create_database` grant. The block creates the database; set `method=GET` to read it. The answer holds no password. POST answers: 201 created; 409 `database_exists`; 409 `project_deleting`; 403 `forbidden` (no grant, too low a role, or a token scoped to another project); any 503 means not now: `databases_unavailable` or another code (the project is busy, storage is down): retry in a few seconds; `secrets_unavailable`: the operator must fix the server, tell the owner. GET answers: 200 with `state`, `desired`, `host`, `port`, `database`, `user` and `connection_string_app` (password hidden); 404 `no_database` if none exists; 403 `forbidden`; 503 (retry in a few seconds).

```bash
(
  set -u
  base="https://buildonv.com"; name=my-app; method=POST
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; [ -s "$dir/token" ] || { echo "no token: sign in first (step 1)"; exit 1; }; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  id=$(cat "$dir/project-$name") && [ -n "$id" ] || { echo "no project id for $name: create the project first (step 2)"; exit 1; }
  curl -sS -X "$method" "$base/v1/projects/$id/database" -H "Authorization: Bearer $(head -n1 "$dir/token")" -w '\nhttp=%{http_code}\n'
)
```

The app gets `DATABASE_URL` when a deployment is handed to the worker, only if the database is running then and the env (step 6) does not set `DATABASE_URL` itself. An app deployed before the database existed does not have it: wait for `state` `running`, then deploy again (step 3). Never ask for or print the password: revealing credentials, start and stop are for the owner in the dashboard (a token is refused).

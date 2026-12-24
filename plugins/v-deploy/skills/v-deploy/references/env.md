# Secrets and variables

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: set the app's configuration, keys and passwords
- Grant: `update_settings` (in the default four)
- Calls: `PUT /v1/projects/{id}/env/{name}`, `GET /v1/projects/{id}/env`, `DELETE /v1/projects/{id}/env/{name}`
- Errors: `422 invalid_env_name`, `env_name_reserved`, `409 kind_change_needs_confirm`, `too_many_env_vars`
- Before this: Sign in once with step 1 of [start.md](start.md). The token file, the `base` check and the error format are the same as there.

## 6. Secrets and variables

Each entry is a **secret** or a **variable**. Use a secret for anything that grants access (passwords, tokens, API keys, URLs with credentials): it is write-only and never comes back. Use a variable for plain settings (`NODE_ENV`, `LOG_LEVEL`, a public URL): its value is returned and every team member sees it. When unsure, use a secret. A change reaches the app with its next deployment, so deploy again (or `POST` the `redeploy` path in the answer). Do not put a real secret in a command you show the user: read it from where the owner keeps it, here from `$MY_VALUE`. PORT and names starting with VOLO_ are reserved. At most 100 entries; values up to 8 KiB, no line breaks. Turning a stored secret into a variable needs `"confirm_visible": true` (409 `kind_change_needs_confirm` otherwise): ask the owner first. With the CLI: `printf %s "$MY_VALUE" | v env set MY_NAME --secret`, `v env set LOG_LEVEL info --var`, `v env list`.

```bash
(
  set -u
  base="https://buildonv.com"; name=my-app; kind=secret   # or kind=variable for a plain setting
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; id=$(cat "$dir/project-$name") || exit 1; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  f=$(mktemp "${TMPDIR:-/tmp}/volo-e.XXXXXX") || exit 1
  code=$(jq -n --arg k "$kind" --arg v "$MY_VALUE" '{kind:$k,value:$v}' | curl -sS -X PUT "$base/v1/projects/$id/env/MY_NAME" \
    -H "Authorization: Bearer $(head -n1 "$dir/token")" -H 'Content-Type: application/json' -d @- -o "$f" -w '%{http_code}')
  if [ "$code" = 200 ]; then jq -r '"\(.var.name) (\(.var.kind)) saved; applies on the next deploy"' "$f"
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null; fi
  rm -f "$f"
)
```

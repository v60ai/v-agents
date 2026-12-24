# Logs and rollback

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: read the build and app logs, or roll back to the previous release
- Grant: `view_logs` for logs, `deploy` for rollback
- Calls: `GET /v1/projects/{id}/logs` (SSE), `GET` and `POST /v1/projects/{id}/rollback`
- Errors: `409 live_changed`, `no_previous_release`, `429 too_many_log_streams` (below)
- Before this: Sign in once with step 1 of [start.md](start.md). The token file, the `base` check and the error format are the same as there.

## 5. Logs

Server-Sent Events: the build and start failure text, then the app's output. The block collects what arrives in 20 seconds and prints it; run it again for more. A stream can end earlier (a proxy cuts an idle stream after 30 seconds today) and lasts 5 minutes at most. `curl: (28) Operation timed out` at the end is expected. No lines yet prints nothing after `HTTP 200`. To resume after a cut, send the last event id as `Last-Event-ID`.

```bash
(
  set -u
  base="https://buildonv.com"; name=my-app
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; id=$(cat "$dir/project-$name") || exit 1; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  h=$(mktemp "${TMPDIR:-/tmp}/volo-lh.XXXXXX"); f=$(mktemp "${TMPDIR:-/tmp}/volo-l.XXXXXX") || exit 1
  curl -sSN --max-time 20 -D "$h" -o "$f" "$base/v1/projects/$id/logs" \
    -H "Authorization: Bearer $(head -n1 "$dir/token")" -H 'Accept: text/event-stream' 2>/dev/null
  code=$(sed -n '1s/[^ ]* \([0-9]*\).*/\1/p' "$h")
  if [ "$code" = 200 ]; then echo "HTTP 200"; grep '^data: ' "$f" | cut -c7- | jq -r '.line'
  else echo "FAILED http=${code:-none}"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null || head -c 300 "$f"; fi
  rm -f "$h" "$f"
)
```

## 7. Roll back

Preview first and show the owner what would go live (`live_deployment_id` is what they would lose, `previous_deployment_id` is what comes back). The second block sends the `live_deployment_id` of the preview the owner agreed to, so a release that went live after the owner agreed is never rolled back by accident.

```bash
(
  set -u; umask 077
  base="https://buildonv.com"; name=my-app
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; id=$(cat "$dir/project-$name") || exit 1; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  f=$(mktemp "${TMPDIR:-/tmp}/volo-r.XXXXXX") || exit 1
  code=$(curl -sS "$base/v1/projects/$id/rollback" -H "Authorization: Bearer $(head -n1 "$dir/token")" -o "$f" -w '%{http_code}')
  if [ "$code" = 200 ]; then
    jq . "$f"
    if [ "$(jq -r .reason "$f")" != null ]; then echo "STOP: no rollback is possible now (reason above); tell the owner."; fi
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null; fi
  rm -f "$f"
)
```

Only if "reason" is null and the owner agreed to this preview, run the rollback. Set `from` to the `live_deployment_id` of that preview, not of a later one; it is sent as `from_deployment_id`, and the block sends nothing when that body cannot be built (a POST with no body would roll back whatever is live); on `409 live_changed` another release went live since: stop, run the preview again and ask the owner again.

```bash
(
  set -u
  base="https://buildonv.com"; name=my-app
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; id=$(cat "$dir/project-$name") || exit 1; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  from='live_deployment_id of the preview the owner agreed to'
  body=$(jq -nc --arg f "$from" '{from_deployment_id:$f}') && [ -n "$body" ] \
    && printf '%s' "$body" | jq -e '.from_deployment_id | test("^[0-9A-Za-z_-]+$")' >/dev/null \
    || { echo "STOP: no rollback sent. Set from to the live_deployment_id of the preview the owner agreed to."; exit 1; }
  f=$(mktemp "${TMPDIR:-/tmp}/volo-r.XXXXXX") || exit 1
  code=$(curl -sS -X POST "$base/v1/projects/$id/rollback" -H "Authorization: Bearer $(head -n1 "$dir/token")" \
    -H 'Content-Type: application/json' -d "$body" -o "$f" -w '%{http_code}')
  if [ "$code" = 202 ]; then jq . "$f"
  elif [ "$code" = 409 ] && [ "$(jq -r '.error.code' "$f" 2>/dev/null)" = live_changed ]; then
    echo "STOP: a different release is live now. Run the preview again and ask the owner again."
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null; fi
  rm -f "$f"
)
```

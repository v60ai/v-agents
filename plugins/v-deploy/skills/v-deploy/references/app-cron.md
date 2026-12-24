# Scheduled jobs in the user's app

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: have V call a path of the app on a timetable (daily digest, cleanup, sync)
- Grant: `deploy` (add, change, remove, run), project view access (read)
- Calls: `/v1/projects/{id}/schedules` (below); `PUT /v1/projects/{id}/env/{name}` to store the secret
- Errors: codes below; the rest in [deploy.md](deploy.md)
- Before this: sign in (step 1), create the project (step 2), deploy the app (step 4)
- CLI: `v schedules list|add|rm|run|runs` (needs the signed-in CLI; `--json` prints the API's answer)

V calls the app over HTTP on a cron timetable. The app does the work when called. V runs no code of yours.

## What to tell the owner first

- Cost: every 100 calls cost `credits_per_100_runs` credits (1 credit = 1 cent). Read it from `GET /v1/projects/{id}/schedules`.
- Limits by plan (from the same answer, `limits`): Free 60 minutes between calls and 2 schedules per project; Starter, Pro and Team 5 minutes and more schedules. Times are **UTC**.
- If `enabled` is false the operator has switched schedules off; writes answer 403 `schedules_disabled`. Say so and stop. Do not fall back silently to an in-app timer.
- A stopped app gets no call: the run is `skipped` (`app_not_running`). A job that must run on time needs Pro or Team.
- With too few credits the run is `skipped` (`credits_required`).

## Steps

1. Add a route to the app, for example `POST /jobs/digest`. Make the job safe to repeat: a call can come twice around a deploy, and a failed call is not retried. Answer 2xx when done. Redirects are not followed: any other status, or no answer within `timeout_secs` (default 30, at most 300), is a failed run.
2. Create the schedule. The body is only: `name` (1-40 of a-z 0-9 - \_), `cron` (five UTC fields, numbers and `* , - /`, no names like MON), `path` (starts with /, up to 512, no spaces), optional `method` (GET default, or POST) and `timeout_secs`. No request body is sent.

```bash
curl -sS -X POST "https://buildonv.com/v1/projects/$PROJECT_ID/schedules" \
  -H "Authorization: Bearer $VOLO_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"digest","cron":"0 7 * * *","path":"/jobs/digest","method":"POST"}'
# or: v schedules add digest "0 7 * * *" /jobs/digest --method POST
```

The 201 answer has the schedule plus `secret` and `secret_header` (`X-V-Schedule-Secret`). **The secret is shown once.** Do not print it into logs or chat history more than needed. 3. Store the secret in the app's environment as a secret ([env.md](env.md)), for example `V_SCHEDULE_SECRET`, then redeploy so the app sees it. Pipe it; never put it in a command line or a file in the repo. 4. In the route, check the secret **before** doing anything. V sends these headers: `X-V-Schedule: <name>`, `X-V-Schedule-Secret: <secret>`, `X-Forwarded-Proto: https`, and `Host` = the app's host. Compare in constant time and answer 401 on a mismatch (Node):

```js
import { timingSafeEqual } from "node:crypto";
function fromV(req) {
  const got = Buffer.from(req.get("x-v-schedule-secret") || "");
  const want = Buffer.from(process.env.V_SCHEDULE_SECRET || "");
  return want.length > 0 && got.length === want.length && timingSafeEqual(got, want);
}
app.post("/jobs/digest", async (req, res) => {
  if (!fromV(req)) return res.sendStatus(401);
  await digest(); // idempotent
  res.sendStatus(204);
});
```

Python: `hmac.compare_digest(got, want)`. Go: `subtle.ConstantTimeCompare`. Never use `==`. 5. Test now, without waiting for the timetable: `POST /v1/projects/{id}/schedules/{sid}/run` (202, runs in the background; billed like a timed run), then `GET .../schedules/{sid}/runs`. A run is `{id, trigger: cron|manual, started_at, status: running|ok|failed|timeout|skipped, status_code, duration_ms, error}`. The last 50 runs are kept 14 days.

## Manage

- List: `GET /v1/projects/{id}/schedules` gives `enabled`, `limits`, `credits_per_100_runs` and each schedule with `next_run_at`, `last_run_at`, `last_status`.
- Change or pause: `PATCH .../schedules/{sid}` with any of name, cron, path, method, timeout_secs, `enabled`. `{"rotate_secret":true}` returns a new secret once; the old one stops working at once, so update the app's secret first or accept failed runs until you do.
- Remove: `DELETE .../schedules/{sid}`.

## Errors ({code, message, fix})

- 422: `schedule_invalid_name`, `schedule_invalid_cron`, `schedule_too_frequent` (has `min_interval_minutes`), `schedule_invalid_path`, `schedule_invalid_method`, `schedule_invalid_timeout`
- 403: `schedules_disabled`, `schedule_limit` (the plan's schedules per project is used up)
- 409: `schedule_name_taken`, `schedule_running` (a call is in flight; no overlap), `schedule_app_not_running` (a manual run while the app is stopped)
- 402: `credits_required`. 503: `schedules_unavailable` (try later). 404: not found.

## Not built

- No request body, no custom headers, no retries, no time zones (UTC only), no cron names (MON, JAN).
- A job longer than 300 seconds: answer 202 at once and finish in the background (Pro or Team).

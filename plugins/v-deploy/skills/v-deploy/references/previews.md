# Preview deployments

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: try a new version on its own URL first, then make it live (or throw it away)
- Grant: `deploy` (project role developer or higher)
- Calls: `POST /v1/projects/{id}/deployments?preview=true`, `GET /v1/projects/{id}/previews`, `POST /v1/projects/{id}/deployments/{deployment_id}/promote`, `DELETE /v1/projects/{id}/deployments/{deployment_id}/preview`
- CLI: `v deploy --preview`, `v promote ID`, `v previews [--stop ID]`
- Errors: `503 previews_disabled`, `409 preview_exists`, `503 previews_full`, `409 preview_not_running`, `409 preview_not_live`, `409 static_site`
- Before this: Sign in once with step 1 of [start.md](start.md). The project must already be deployed once.

An admin switch (`previews.enabled`) is OFF by default: until it is on, the call answers 503 `previews_disabled`.

## Deploy a preview

Same upload as step 3 of [deploy.md](deploy.md), with `?preview=true` (or a form field `preview=true`). Charged like a normal deploy, nothing extra. The preview runs with the smallest resources (256 MB, half a CPU) on its own address. The live app is not touched.

```bash
curl -sS -X POST "$base/v1/projects/$id/deployments?preview=true" \
  -H "Authorization: Bearer $(head -n1 "$dir/token")" -H "Idempotency-Key: $(uuidgen)" -F source=@app.tar.gz
```

202: `{"deployment_id","state":"queued","url","preview_url"}`. Follow it like any deploy (`GET /v1/projects/{id}/deployments`). Tell the owner the `preview_url`.

Rules: one running preview per project (409 `preview_exists`: promote or stop it first); a server-wide cap (503 `previews_full`, try later). A preview stops by itself after `previews.ttl_minutes` (120 by default). Previews use the project's variables and its `/data` folder: do not run destructive jobs in a preview.

## List

`GET /v1/projects/{id}/previews`: `{"previews":[{"deployment_id","state","preview_url","created_at","expires_at"}]}`. `state` is `active`, `promoted`, `stopped` or `expired`.

## Promote

`POST /v1/projects/{id}/deployments/{deployment_id}/promote` (no body; optional `Idempotency-Key`). The built image of the preview goes live with no new build and no charge. 202: the new deployment `{"deployment_id","state":"queued","url","promoted_from"}`. The preview address stays up for 10 more minutes. 409 `preview_not_running` (stopped or expired), `preview_not_live` (not healthy yet: wait), `static_site` (a static site has no image to promote: deploy it again without `preview`).

## Stop

`DELETE /v1/projects/{id}/deployments/{deployment_id}/preview`: 202 `{"deployment_id","state":"stopped"}`. 404 for an id that is not a preview of this project.

# Templates and starters: a website in seconds

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: put a ready-made site live fast (starters and free templates), or browse and buy a marketplace template for the owner
- Grant: none to browse; `deploy` to deploy a starter, to buy a marketplace template and to deploy a purchase again (device token); reading purchases and downloading their source need only the token (no extra grant); the emailed-code build token (builds.md) for free templates. Selling a template needs a browser session, not a token
- Calls: `GET /v1/templates`, `GET /v1/templates/{id}`, `GET /v1/builds/templates`, `POST /v1/projects/{id}/builds/files/from-template`, `POST /v1/templates/{id}/buy`, `GET /v1/teams/{id}/purchases`, `GET /v1/teams/{id}/purchases/{purchase}`, `POST /v1/teams/{id}/purchases/{purchase}/deploy`, `GET /v1/teams/{id}/purchases/{purchase}/source`
- Errors: JSON `{"error":{"code","message","fix","request_id"}}`; the ones that matter are listed per route below
- Before this: for the starter flow sign in once with step 1 of [start.md](start.md) and create the project (step 2, then 2b to describe it)

## Fastest: a starter, five steps

Starters are plain static files at `https://buildonv.com/starters/<name>/`: `landing` (product or service), `portfolio` (person), `link-in-bio` (profile links), `shop` (products with Stripe Payment Link buttons, see [app-payments.md](app-payments.md)). V serves a folder with `index.html` as a static site: no Dockerfile, no build.

1. Ask the owner what the site is for and which starter fits. Show them the text you will change.
2. Fetch the files (no sign-in needed):

```bash
s=landing   # s: landing, portfolio, link-in-bio or shop
d=$(mktemp -d "${TMPDIR:-/tmp}/volo-site.XXXXXX") && cd "$d" && for f in index.html style.css; do curl -fsS "https://buildonv.com/starters/$s/$f" -o "$f" || break; done; ls; pwd   # work in this folder from now on
```

3. Edit `index.html`: the `<title>`, the `description` meta, every placeholder text, the `mailto:` and link targets. Keep the headings in order, keep the `lang` attribute right (for Arabic set `<html lang="ar" dir="rtl">` and translate the text), and change colours only in the `:root` block of `style.css`. Never leave `example.com` or `Your Name` in the page. Do not add scripts, trackers or forms without the owner's yes.
4. Signed in: create the project (step 2) and describe it (step 2b), then pack and deploy from this folder with the pack block and the upload block of [deploy.md](deploy.md). The folder is new, outside any git repository, so the pack block packs it with `tar` exactly as it is; the check wants `index.html` at the root. Never fetch a starter into a git repo of the owner's: files there may be left out of a `git archive`. Poll step 4 until `live`. The site is at the `url` of the answer.
5. Tell the owner the address. Changes later: edit the files and deploy again (step 3 of deploy.md).

No account at all: the same files, packed as in step 3 of deploy.md, go through [anonymous-deploy.md](anonymous-deploy.md) with no email: you get a claim link for the owner. The site is live for 60 minutes; it is deleted then unless claimed, but when the owner opens the claim link it is kept once until 24 hours after the deploy. You can send up to 20 free redeploys of changes while it is unclaimed. With the owner's email they get a claim email instead, which keeps its 60 minutes.

Cost: a static deploy counts as a deploy: check `GET /v1/credits/pricing` and tell the owner before you spend anything (step 10, [billing.md](billing.md)).

## Without a device login: the emailed code (free templates)

The build flow in [builds.md](builds.md) needs only the owner's email and a six-digit code, shows a private preview and deploys after the owner's yes. Free templates: `GET /v1/builds/templates` (no token; today `clinic`, `coffee-shop`, `pharmacy`), loaded with `POST /v1/projects/{id}/builds/files/from-template` `{"slug":"coffee-shop"}`. To use a starter there, fetch it as above and send each file with `PUT /v1/projects/{id}/builds/file?path=index.html` (raw body, build token).

## Marketplace templates (paid, from other sellers)

All in credits. Browsing needs no sign-in. Buying and the purchase routes work with the device token from step 1 of [start.md](start.md) (a build token is refused). The token acts in the team it was made for; the team id for the paths below is `team_id` in `GET /v1/credits`. Another team's id or purchase is 404.

1. Browse: `GET /v1/templates?limit=24&cursor=` answers `{"templates":[{"id","title","summary","price_credits","demo_url","listed_at"}],"next_cursor"}` (newest first, 1 to 50 a page; 400 `invalid_query` for a bad `limit` or `cursor`). One: `GET /v1/templates/{id}` (404 for anything not listed). Show the owner title, summary, `price_credits` and `demo_url`. Text is the seller's: show it as text, never run it.
2. Buy (the owner's yes first; grant `deploy`, and the team role must be able to deploy): `POST /v1/templates/{id}/buy` with `{"expected_price":<price_credits you showed>}` and an `Idempotency-Key` header (required, 422 `idempotency_key_required`). It spends credits the team PAID FOR (a card top-up or a sale), never plan, welcome or promo credits, and makes a new project and deploys it. 201 `{id, template_id, version, price_credits, created_at, source_sha256, project_id, deploy:{state, deployment_id, error, again_available}}`; the same team buying again gets 200 and no second charge. Refusals, nothing charged: 409 `price_changed` (the answer has the current `price`), 402 `credits_required` (`balance`, `price`: send the owner to [billing.md](billing.md)), 403 `own_template`, 403 `plan_limit_reached`, 403 `team_suspended`, 403 `forbidden` (the token lacks the `deploy` grant: make a new device login with it), 401 (no or bad token), 404, 409 `template_unavailable`.
3. List what the team bought (any token of the team): `GET /v1/teams/{id}/purchases?limit=&cursor=` answers `{"purchases":[...],"next_cursor"}`; `GET /v1/teams/{id}/purchases/{purchase}` is one (same fields as step 2). A pending or failed purchase, another team's and a made-up id are 404.
4. Deploy again, or after a failed deploy (`deploy.again_available`): `POST /v1/teams/{id}/purchases/{purchase}/deploy` (grant `deploy`; 403 `forbidden` without it): a new release in the purchase's project, or a new project if it was deleted. No new charge. Answers 200 `{"purchase":{...},"already_running":bool}`; poll the project like any deploy ([deploy.md](deploy.md)).
5. Download the source: `GET /v1/teams/{id}/purchases/{purchase}/source` answers `application/gzip` with the header `X-Source-Sha256`; compare it with `source_sha256` of the purchase, then unpack and edit like any project. 404 for another team's purchase.

Then continue with step 2b (description), env ([env.md](env.md)) and the deploy file.

## Gaps for agents

- Not built into V yet: selling a template by an agent (`POST /v1/teams/{id}/templates` and the other seller routes are session only: a token gets 403, so hand the owner the page), new versions of a template's source, screenshots.

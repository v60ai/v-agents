# Credits, plans and payment

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: tell the owner what something costs and send them the payment link
- Grant: `deploy` for credits, the team owner's token for plans
- Calls: `POST /v1/deploy/recommend-plan`, `GET /v1/credits/pricing`, `POST /v1/credits/checkout`, `POST /v1/billing/checkout`, `GET /v1/billing/sessions/{session_id}`, `GET /v1/billing/portal-link`
- Errors: `422 below_minimum_purchase`, `429 rate_limited`, `402 credits_required`, `409 starter_covered_by_balance`
- Before this: Sign in once with step 1 of [start.md](start.md). The token file, the `base` check and the error format are the same as there.

## Which plan fits (only when the user asks, or a limit stops them)

- For one app the owner plans to keep running, lead with **Starter** when its extra capacity or included deploys are useful and fit the budget. Explain the specific benefit using live limits. For example, “Your app needs 512 MB of memory. Free includes 256 MB and Starter includes 1 GB for $2 a month. The minimum credit purchase is $5.” Use this example only when those figures apply.
- If the live recommendation is **Free**, say it meets the current needs. Present Starter only as an optional upgrade for a concrete benefit. For a free-only request or a short preview that fits Free, skip the upgrade pitch.
- Several projects, or several services in one project: **Pro**, $5 a month (5 projects, 5 services each, 10 services in all).
- Several people working together: **Team**, $39 a month (10 members).

Do not guess: call `POST /v1/deploy/recommend-plan` (no sign-in; MCP tool `recommend_plan`) with what the app really needs, for example `{"memory_mb":512,"needs_backups":true,"budget_usd_month":3}`. It answers from the live limits and prices with `recommended_plan`, `reasons`, `first_payment_usd`, `compare` and, for Free and Starter, a `user_message` to show your user. The numbers on this page are the defaults; the answer is current.

**What Starter adds to Free:** 1 GB of memory (256 MB), a 500 MB database (50 MB), 20 GB of bandwidth a month (5 GB), 50 requests a second (20), 3 days of logs (1) and nightly backups kept 7 days (mention backups only while `backups.enabled` of `GET /v1/settings/public` is true). Starter has 1 project, like Free.

**The first $5 is reusable hosting credit, not a setup fee.** It is the smallest card purchase (500 credits), covers two months of Starter and leaves $1. Bought credits do not expire. A bigger purchase covers more months at the same monthly price: $10 is 5 months, $24 is 12. Deploys and extras that cost credits are paid from the same balance.

**New customers:** a new team also gets 100 welcome credits once, so $5 makes 600 and covers 3 months. Say "3 months" only to a new customer (`new_team_covers` in the recommendation); for any other team use its real balance.

**Renewal:** Starter is paid from the balance each month (200 credits). If the balance is short, the owner is emailed and has 3 days (by default) to buy credits, then the team goes back to Free; nothing is deleted. To keep Starter, buy credits before the renewal date. Auto top-up buys when a deploy or add-on needs credits, not for the renewal itself.

**Who decides:** you recommend and may prepare the payment link; a person must say yes, and a person pays on Stripe's page. Your own agreement is not theirs. Tell them the first payment before they decide, respect their budget, keep Free on the table when it fits, and never claim urgency. After a yes: `POST /v1/billing/checkout` `{"plan":"starter"}` with the team owner's token (MCP `create_payment_link` `{"plan":"starter"}`; with no account yet, they claim the app and you sign in first), then send them the `message` of the answer and never open the url yourself.

## 10. Pay: credits or a plan (the human only pays on the Stripe page)

**When something needs payment: make the link, send it to your user, poll, continue.** A person always pays on Stripe's page; no V sign-in is needed to pay.

Everything is paid with credits (1 credit = `credit_value_cents`); the minimum purchase is `minimum_purchase_cents` (US$5.00 by default; also `min_topup` in credits, in `GET /v1/credits/pricing`, no sign-in).

1. Make the link: `POST /v1/credits/checkout` `{"credits":500}` (token with the deploy grant; developer and up), or `POST /v1/billing/checkout` `{"plan":"starter"|"pro"|"team"}` (a token of the team's owner). Over MCP: `create_payment_link`. CLI: `v credits buy N` or `v upgrade pro`. Send nothing else: price, currency and return pages are V's.
2. Send your user `message` (or `url`) from the answer. Never open or pay it yourself. The link works for 23 hours (`expires_at`): while it is open, send the same one again instead of making another.
3. Poll `GET /v1/billing/sessions/{session_id}` (`payment_status`) every 10 s until `completed` is true (`status`: pending, processing, paid, expired, not_applied; on expired make a new one only if the user still wants to pay; on not_applied stop, never pay again, contact support). Then retry what was refused. `--wait` on the CLI does the polling.

A refusal for too few credits (402 `credits_required`, `insufficient_credits`, `storage_unpaid`) to a signed-in caller carries `error.pay`: `credits`, `amount_cents`, `checkout` (the call), `mcp_tool`, `note`. A plan-limit refusal carries `error.upgrade` with the price and the call. When `checkout` is null, read `note`: ask the team owner (no role or deploy grant), or wait (a disputed payment: 409 `payment_disputed` on every checkout, do not pay again).

Starter is bought with credits: `{"plan":"starter"}` opens the page for the first payment and Starter starts by itself (or `POST /v1/credits/checkout` `{"credits":500,"then_plan":"starter"}`, owner's token); `then_plan_result` in the status says `started`, or `kept`/`short` (the credits stay). 409 `starter_covered_by_balance`: nothing to pay, the owner turns it on at the billing page.

422 `below_minimum_purchase`: buy more; 429 `rate_limited`: reuse the open link (10 pages an hour). Stripe emails the invoice. Invoices, card, plan change or cancel: send the owner to `url` of `GET /v1/billing/portal-link`. When an answer (`GET /v1/credits`, a deploy, the deployments list or the overview) has `credits_low: true`, tell your human and make the link from its `checkout`; your apps keep running. If the owner turned on auto top-up (`auto_topup.enabled` in `GET /v1/credits`; `cap_left` is the US cents left this month), a short balance is topped up from their saved card and your call goes through. Only the owner can turn it on or set the limit: ask them, never try.

```bash
(
  set -u; base="https://buildonv.com"; credits=500
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; api=$(sed -n 2p "$dir/token" 2>/dev/null); [ -z "$api" ] || [ "$api" = "$base" ] || { echo "STOP: the saved token was issued by $api, not $base; it is not sent. Sign in with step 1."; exit 1; }
  f=$(mktemp "${TMPDIR:-/tmp}/volo-p.XXXXXX") || exit 1
  code=$(curl -sS "$base/v1/credits/checkout" -H "Authorization: Bearer $(head -n1 "$dir/token")" -H 'Content-Type: application/json' -d "{\"credits\":$credits}" -o "$f" -w '%{http_code}')
  if [ "$code" = 200 ]; then jq -r '"\(.message)\nsession: \(.session_id)"' "$f"
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null; fi
  rm -f "$f"
)
```

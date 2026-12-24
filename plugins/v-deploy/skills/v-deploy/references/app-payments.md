# Payments in the user's app

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: let the people who use the app you deploy pay for things (a product, a booking, a subscription), with Stripe in the user's OWN Stripe account
- Grant: `update_settings` (to set the keys), `deploy`
- Calls: `PUT /v1/projects/{id}/env/{name}`, a deploy
- Errors: `422 env_name_reserved` (do not name a variable `PORT` or `VOLO_*`); Stripe's own errors come from Stripe
- Before this: sign in (step 1), create the project (step 2), [env.md](env.md)

**Not built into V:** V is not a payment processor and holds none of the user's money. The user's customers pay Stripe, and the money goes to the user's own Stripe account. This is separate from V's own credits ([billing.md](billing.md)), which pay for V.

## Rules

- Never handle card data. No card number field in the app, no card details in logs or the database. The customer pays on a page Stripe hosts.
- The user creates and owns the Stripe account. Do not create it for them, and never ask for their Stripe password.
- Test mode first. Build and check everything with test keys (`sk_test_`) and Stripe's test cards; the owner switches to live keys only after a test purchase worked.
- Keys are secrets (env.md, `kind=secret`), read from where the owner keeps them, never printed or committed. Prefer a restricted key with only the permissions the app uses.
- A payment is real only when Stripe's webhook says so. Do not trust the page the customer returns to.

## Simplest: Payment Links (no server code)

For a fixed list of products (the `shop` starter, `https://buildonv.com/starters/shop/`):

1. The owner creates a Payment Link per product in their Stripe dashboard (test mode first) and gives you the `https://buy.stripe.com/...` addresses.
2. Put each address in the "Buy" button of the page. Do not leave a `REPLACE_WITH` address in a deployed page.
3. Deploy ([deploy.md](deploy.md)). Test with a test card, then repeat with live links.

## An app with its own checkout (Checkout Sessions)

1. Set secrets: `STRIPE_SECRET_KEY` (the owner's key) and `STRIPE_WEBHOOK_SECRET` (from step 4), with the step 6 block of env.md. Set `PUBLIC_URL` as a variable. Deploy again so the app sees them.
2. A route in the app creates a Checkout Session on the server with Stripe's SDK for the app's language (`mode`: `payment` or `subscription`, the price ids, `success_url` and `cancel_url` on `PUBLIC_URL`) and redirects the customer to the session's `url`. Take prices from your own list on the server, never from the browser.
3. A webhook route, for example `POST /stripe/webhook`, reads the RAW request body and verifies the `Stripe-Signature` header with `STRIPE_WEBHOOK_SECRET` (the SDK's `constructEvent` or equivalent). Reject a bad signature with 400. Act on `checkout.session.completed` (and `invoice.paid` for subscriptions): mark the order paid in Postgres ([database.md](database.md)).
4. The owner adds the webhook endpoint `https://<the app's address>/stripe/webhook` in Stripe (test mode first) with those events and gives you its signing secret for step 1.
5. Handle repeats: Stripe may send an event twice or late. Store the event id and skip one already seen.
6. Tell the owner to make a test purchase with card `4242 4242 4242 4242` and check that the order is marked paid.

## Gaps

- V has no payments service of its own for the user's customers; each app carries its Stripe code.
- Stripe retries webhooks for days, but tell the owner a Pro or Team plan is safer for a shop.
- Taxes, invoices and refunds are the owner's to set up in Stripe.

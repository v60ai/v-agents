# Email from the user's app

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: send mail from the app you deploy on V (welcome, receipts, password reset, magic links) through V, with a send-only key
- Grant: `deploy` (domains, keys, test sends); the app itself needs only its send key
- Calls: `POST /v1/projects/{id}/email/keys`, `.../email/send`, `.../email/domains`, `.../email/messages`; CLI `v email ...`
- Errors: 409 `app_email_disabled`, 503 `email_provider_not_configured`, 402 `credits_required`, 429 `email_daily_cap`, 422 `sender_not_verified` (all below)
- Before this: sign in (step 1), create the project (step 2), deploy it ([deploy.md](deploy.md))

**Sending stays off until the mail provider is configured.** The owner switches app email on in the admin settings (`app_email.enabled`, off by default) and the operator configures the provider. Until then every send answers 409 `app_email_disabled` or 503 `email_provider_not_configured`, and V sends nothing. Do not work around this with another provider unless the owner asks for it: then use the provider's HTTPS API (port 443) and store its key as a V secret ([env.md](env.md)). V keeps outbound SMTP ports (25, 465, 587, 2525) blocked for apps.

## How it works

1. A project gets a **send key** (`vmk_...`, send-only, shown once). V stores it as the secret `V_EMAIL_KEY` of the project; it reaches the app on the next deploy.
2. The app calls `POST https://buildonv.com/v1/projects/{id}/email/send` with `Authorization: Bearer $V_EMAIL_KEY`. The key works on this one route of its own project and nowhere else; revoke it any time.
3. The sender is `no-reply@<the project's app address>` unless you add a **sending domain**: a custom domain the project already verified ([domains.md](domains.md)), with SPF and DKIM records.

## Steps

1. Ask the owner what mail the app sends and who gets it first (themselves). Check it is allowed: if a call answers 409 `app_email_disabled`, tell the owner it is not switched on yet and stop.
2. Create the key (any token with `deploy`). Replace PROJECT_ID. The answer has `secret` once: do not print it or save it in a file.

```bash
curl -sS -X POST "https://buildonv.com/v1/projects/PROJECT_ID/email/keys" \
  -H "Authorization: Bearer $VOLO_TOKEN" -H "Content-Type: application/json" \
  -d '{"label":"production"}'
# CLI: v email keys create --project PROJECT_ID --label production
```

`env.set` true means `V_EMAIL_KEY` is stored: deploy again so the app sees it (`v deploy`, or `POST /v1/projects/{id}/redeploy`). `env.reason` `secrets_unavailable` means the server cannot store secrets: ask the owner to put the key into the app by another way. 3. Optional, a sender on the owner's own domain. It must already be a verified custom domain of the project.

```bash
curl -sS -X POST "https://buildonv.com/v1/projects/PROJECT_ID/email/domains" \
  -H "Authorization: Bearer $VOLO_TOKEN" -H "Content-Type: application/json" \
  -d '{"domain":"example.com"}'
# CLI: v email domains add example.com --project PROJECT_ID
```

The answer has `records`: SPF (TXT at the domain), DKIM (CNAME) and a DMARC suggestion (TXT, not required). Give them to the owner to add at their DNS ([migrate-dns.md](../../v-migrate/references/migrate-dns.md) shows how). A record with `value: null` or `records_ready: false` means the provider is not configured yet: wait. Then `POST .../email/domains/example.com/verify` (`v email domains verify example.com`) until `verified` is true; DNS can take a while, and a check twice within 10 seconds is 429 `verify_too_soon`.

4. In the app, one function. Send in the background, never block a page on it; log the status code, never the key or the body. Node (18 or newer, no package):

```js
// mail.js: needs PROJECT_ID (a plain variable) and V_EMAIL_KEY (the secret above)
import { randomUUID } from "node:crypto";

export async function sendMail({ to, subject, text, html, from }, idempotencyKey = randomUUID()) {
  const res = await fetch(`https://buildonv.com/v1/projects/${process.env.PROJECT_ID}/email/send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.V_EMAIL_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ to, subject, text, html, from }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`mail failed: ${res.status} ${body.code}`);
  return body.id;
}
```

Python (standard library only):

```python
import json, os, urllib.request, urllib.error, uuid

def send_mail(to, subject, text, html=None, sender=None, key=None):
    url = f"https://buildonv.com/v1/projects/{os.environ['PROJECT_ID']}/email/send"
    body = {"to": to, "subject": subject, "text": text, "html": html, "from": sender}
    req = urllib.request.Request(
        url,
        data=json.dumps({k: v for k, v in body.items() if v is not None}).encode(),
        method="POST",
        headers={
            "Authorization": f"Bearer {os.environ['V_EMAIL_KEY']}",
            "Content-Type": "application/json",
            "Idempotency-Key": key or str(uuid.uuid4()),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            return json.load(res)["id"]
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"mail failed: {e.code} {json.load(e).get('code')}")
```

Use one `Idempotency-Key` per mail you mean to send (an order id, a reset request id): a retry with the same key returns the first message instead of sending again. 5. Make links in mail point at the app's real address (`url` of the deploy, or the custom domain) from a variable `APP_URL`, not a guessed host. 6. Send one test mail to the owner (`v email send --to owner@example.com --subject Test --text Hello --project PROJECT_ID`), then `GET .../email/messages` (`v email messages`) and show them the status.

## The send body

| Field      | Rule                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `to`       | One address or a list of at most 50 (duplicates are dropped)                                                                                                                 |
| `subject`  | One line, at most 200 characters                                                                                                                                             |
| `text`     | Required, the plain text part, at most 100,000 bytes                                                                                                                         |
| `html`     | Optional, at most 200,000 bytes. For Arabic or other right-to-left mail write `<html dir="rtl" lang="ar">` and `<body dir="rtl">` yourself: V sends your HTML as it is       |
| `from`     | Optional: an address on a verified sending domain of the project, or on the project's own app address. Left out: `no-reply@<project host>`. Other: 422 `sender_not_verified` |
| `reply_to` | Optional address                                                                                                                                                             |

The answer is 202 `{"id","status":"sent","message":{...},"suppressed":[...],"replayed":false}`. `suppressed` lists addresses that bounced or complained before and were skipped.

## Limits and price

- A daily cap of recipients per team, by plan (admin settings; proposed Free 50, Starter 1,000, Pro 10,000, Team 25,000), counted per UTC day: past it 429 `email_daily_cap` with `cap`. Read the real numbers from the owner, never from memory.
- A price per 1,000 recipients in credits (proposed 10 credits, 1 credit = 1 cent), taken as whole credits add up: 402 `credits_required` with `balance` and `price` when the team cannot pay, and nothing is sent. A mail the provider refuses is refunded.
- At most 5 live send keys and 5 sending domains per project; revoke with `DELETE .../email/keys/{key_id}` (`v email keys revoke ID`), which also removes `V_EMAIL_KEY` when it held that key.
- V stores no mail body, only who, subject, status and time, for 30 days.

## Errors

| Status and code                                                                                                                        | What to do                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 409 `app_email_disabled`                                                                                                               | The owner has not switched app email on. Stop and tell them                                                                                    |
| 503 `email_provider_not_configured`                                                                                                    | The server has no mail provider yet. Retry later, tell the owner                                                                               |
| 422 `domain_not_verified`                                                                                                              | Add and verify the custom domain first (domains.md)                                                                                            |
| 422 `sender_not_verified`                                                                                                              | Use a verified domain or leave out `from`                                                                                                      |
| 422 `invalid_recipients`, `too_many_recipients`, `invalid_subject`, `invalid_text`, `invalid_html`, `invalid_from`, `invalid_reply_to` | Fix that field                                                                                                                                 |
| 402 `credits_required`                                                                                                                 | When something needs payment: make the link, send it to your user, poll, continue. `error.pay` has the call; `v credits buy N` prints the link |
| 429 `email_daily_cap`                                                                                                                  | Wait for 00:00 UTC or ask for a higher plan                                                                                                    |
| 503 `email_send_failed`                                                                                                                | The provider did not accept it; if `fix` says it may have gone out, check `GET .../email/messages` before sending again                        |

## Limits to tell the owner

- Mail triggered by a visitor is fine. A timed mail needs [app-cron.md](app-cron.md), and a job that must run on time needs Pro or Team.
- Deliverability (spam folders) depends on the domain's SPF, DKIM and DMARC records and on what the app sends; V does not promise inbox placement.

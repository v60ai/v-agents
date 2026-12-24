# Point the domain at V (DNS)

Part of [Move a website to V](move.md). Also read [the custom domains guide](../../v-deploy/references/custom-domains.md) for how V's records work.
Free and Starter allow 1 custom domain, Pro 3 and Team 20; more need the `domain` extra: the price is in `GET /v1/credits/pricing`. Tell the owner before you add one.

## 1. What V gives you

With the `manage_domains` grant (ask for it at sign-in), add and check the name through the API:

1. `POST /v1/projects/{id}/domains` with `{"name":"www.example.com"}`: 201 with `id`, `txt_name`, `txt_value`, `state` (`pending`) and `traffic` (`kind`: `apex`, `subdomain` or `unsure`; `record`: `CNAME` or `ALIAS`; `target`; `https`).
   Add each name you need (the bare domain and `www` are two names). Errors: 403 `plan_limit_reached` (carries the price: ask the owner), 422 `invalid_domain_name`, 409 `domain_already_added` or `domain_in_use`, 409 `domain_limit`.
2. Create the TXT record `txt_name` = `txt_value` in DNS (proof that the owner controls the name). Keep the existing TXT records.
3. `POST /v1/domains/{id}/verify` (30 a hour per team). Read `state`: `proved` is the goal. `pending` after a 200 means DNS has not shown the record yet: wait a minute or more and ask again.
4. Create the web record at the names in `traffic`: a `CNAME` from `www` (or any subdomain) to `traffic.target`; for the bare domain an `ALIAS`/`ANAME`/flattened CNAME to `traffic.target`.
   `unsure` (names like `shop.co.uk`): show both options and pick by the provider's capabilities. Never use an IP address.
5. `GET /v1/projects/{id}/domains` until the name is `proved` and `serving` is true; then open `https://name` and check the certificate (V gets one by itself, usually within minutes).
6. `DELETE /v1/domains/{id}` removes a name (the owner's decision only).

## 2. Rules that always apply

- Save every existing DNS record first (type, name, value, TTL) in your private notes. This is your way back.
- Keep MX (email), SPF, DKIM and DMARC records and all unrelated TXT records exactly as they are. Email must not stop.
- Remove only the old web records of the name you move: an A, AAAA or CNAME on `@` or `www` that points to the old host. A leftover record sends some visitors to the old site and stops the certificate.
- Lower the TTL to 300 seconds a day before the switch if you can; set it back after.
- No Cloudflare proxy (orange cloud) on the V records: use DNS only (grey cloud).
- A CAA record, if any, must allow `letsencrypt.org`.
- Do not change nameservers or move the registration unless the owner asks for it.

## 3. Option A: you change the records (the owner gives you API access)

Ask the owner: "Do you want me to change the DNS records myself? I need a key from your DNS provider that can only edit DNS for this one domain."
If yes, the owner creates the key and sets it themselves as an environment variable where you run. Never ask them to paste it into the chat; keep it out of files and logs. Use it only for that zone and drop it after the move.

**Cloudflare:** the owner opens dash.cloudflare.com, My Profile (top right), API Tokens, Create Token, "Edit zone DNS" template, under Zone Resources picks Include, Specific zone, the domain, then Continue to summary and Create Token, and copies the token.
Then, with `Authorization: Bearer <token>`:

1. `GET https://api.cloudflare.com/client/v4/zones?name=example.com` gives the zone `id`.
2. `GET /client/v4/zones/{zone}/dns_records?per_page=100` lists records (save them).
3. `POST /client/v4/zones/{zone}/dns_records` with `{"type":"TXT","name":"_v-challenge.www.example.com","content":"<txt_value>","ttl":300}`.
4. Change the web record: `POST` (or `PATCH /dns_records/{id}` on the old one) `{"type":"CNAME","name":"www","content":"<traffic.target>","ttl":300,"proxied":false}`; for the bare domain `{"type":"CNAME","name":"example.com","content":"<traffic.target>","proxied":false}` (Cloudflare flattens it). Delete the old A/AAAA record of that name.

**Other providers** (Namecheap, GoDaddy, Porkbun, DigitalOcean, Route 53, Google Cloud DNS, Hetzner and others) have DNS APIs with a key or token: ask the owner for the key that has DNS edit rights only,
read the provider's API docs, and follow the same pattern: list records, save them, add the TXT, verify, change the web record, delete the old web record. Do not use a key that can do more than DNS if a narrower one exists.
If the provider's API does not work or the key lacks rights, switch to option B.

## 4. Option B: the owner changes the records (click by click)

Give the owner a short list of exact records: for each, Type, Host/Name, Value. Do the TXT first, then wait for `proved`, then the web record. Say which provider screen to open. After each step, tell them what to do next.
The Host (Name) field usually wants only the part before the domain: for `_v-challenge.www.example.com` in the zone `example.com` type `_v-challenge.www`; for the bare domain type `@` (or leave it empty).
Ask them to tell you when each record is saved. If the owner does not know where the DNS is managed, look it up: the nameservers of the domain (`dig NS example.com` or an online lookup) name the provider.

**Namecheap** (the domain uses "Namecheap BasicDNS"):

1. Sign in at namecheap.com, Domain List, click **Manage** next to the domain, open the **Advanced DNS** tab.
2. Under Host Records, click **Add New Record**. Type `TXT Record`, Host `_v-challenge` (plus `.www` etc. for a subdomain), Value the code, then the green check.
3. For `www`: Type `CNAME Record`, Host `www`, Value the target. For the bare domain: Type `ALIAS Record`, Host `@`, Value the target.
4. Delete the old `A Record` for `@` and the old `CNAME` for `www` (or a "URL Redirect Record") that pointed to the old host. Leave MX and other TXT records.

**GoDaddy:**

1. Sign in, My Products, next to the domain click **DNS** (Manage DNS).
2. **Add New Record**: Type `TXT`, Name `_v-challenge`, Value the code, TTL 1/2 hour, Save.
3. For `www`: edit the existing `CNAME` named `www` (or add one) so Value is the target. GoDaddy has no ALIAS for the bare domain: delete the old `A` record for `@`, then open the domain's **Forwarding** (Domain Settings, Forwarding) and forward `example.com` to `https://www.example.com` (permanent 301). Add `www` to V, not the bare name.
4. Leave MX and other records.

**Cloudflare:**

1. Sign in at dash.cloudflare.com, click the domain, **DNS**, **Records**.
2. **Add record**: Type `TXT`, Name `_v-challenge`, Content the code, Save.
3. Add Type `CNAME`, Name `www` (or `@` for the bare domain: Cloudflare flattens it), Target the target, set the cloud to **DNS only** (grey), Save. Delete the old `A`/`AAAA`/`CNAME` for that name.

**Google Domains / Squarespace Domains** (Google Domains moved to Squarespace):

1. Sign in at domains.squarespace.com, click the domain, **DNS**, **DNS settings**, scroll to **Custom records**.
2. **Add record**: Type `TXT`, Host `_v-challenge`, Data the code.
3. For `www`: Type `CNAME`, Host `www`, Data the target. For the bare domain use `ALIAS` if the list offers it (Host `@`); if not, add only `www` to V and use the **Forwarding** setting from the bare domain to `https://www.example.com`.
4. Delete old records that point to the old host (the Squarespace/Google default `A` records for `@`, for example). Leave MX and email records.

**Porkbun:**

1. Sign in, Domain Management, click **DNS** next to the domain (or Details, DNS Records).
2. Add: Type `TXT`, Host `_v-challenge`, Answer the code, Add.
3. `www`: Type `CNAME`, Host `www`, Answer the target. Bare domain: Type `ALIAS`, Host empty, Answer the target. Delete Porkbun's default parking `ALIAS`/`CNAME` and any old `A` record.

**Any other provider:** open the DNS or Zone editor of the domain and add a `TXT` record with host `_v-challenge`, then a `CNAME` for `www`; for the bare domain look for `ALIAS`, `ANAME` or "CNAME flattening".
Without it, point only `www` at V and use the provider's redirect/forwarding for the bare domain. Remove the old web records and leave email records alone.

When the owner says it is done, run `verify`, then read the domain list until it is `proved` and `serving`, then the release check in the main guide. Tell the owner it can take up to a few hours to reach everyone, and that you will check again.

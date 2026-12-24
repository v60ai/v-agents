# Connect your own domain to a V app

This guide takes you from a deployed V app to your app on `https://your-domain`. You need access to the DNS
settings of your domain (at your registrar or DNS host, for example Cloudflare, GoDaddy or Namecheap).

V never asks you for an IP address. Every domain points at one name, `domains.buildonv.com`. If V moves to
another server, V changes that name, and you change nothing.

## Step 1. Add the domain in V

Open your project, then **Domains**, and add the name, for example `shop.example.com` or `example.com`.

- Each name is separate. `example.com` and `www.example.com` are two domains: add both if you want both.
- Your plan sets how many custom domains you can have.

## Step 2. Prove the domain is yours

V shows a TXT record for the name:

| Type | Name                       | Value                |
| ---- | -------------------------- | -------------------- |
| TXT  | `_v-challenge.<your name>` | the value shown in V |

Add it at your DNS host, then press **Verify**. DNS can take from a few minutes to a few hours to update. If V
does not find the record yet, wait and press Verify again.

At many DNS hosts you type only the part before your domain: for `_v-challenge.shop.example.com` in the zone
`example.com`, the name is `_v-challenge.shop`.

## Step 3. Point the name at V

The domains page shows the record for your name. There are two cases.

**A subdomain** (`www.example.com`, `shop.example.com`): add a CNAME record.

| Type  | Name                                | Points to              |
| ----- | ----------------------------------- | ---------------------- |
| CNAME | `www` (the part before your domain) | `domains.buildonv.com` |

**A root domain** (`example.com`, or a country domain such as `shop.co.uk` or `shop.go.jp`): DNS does not
allow a CNAME at the root. When V cannot tell whether a name is a root domain, the page shows both options. Use one
of these:

1. An **ALIAS** record (also called ANAME or CNAME flattening) from the root (often written `@`) to
   `domains.buildonv.com`.
2. If your DNS host has no ALIAS: add `www.example.com` in V instead, point `www` at `domains.buildonv.com` with
   a CNAME, and set a redirect from `example.com` to `www.example.com` at your DNS host or registrar
   (often called forwarding).

In both cases, **remove any other A, AAAA or CNAME record on that name**, for example an old record that
pointed at a previous host. A leftover record sends some visitors elsewhere and stops the certificate.

## Step 4. HTTPS is automatic

Once the name points at V and is verified, V requests a free Let's Encrypt certificate, usually within a few
minutes. There is nothing to upload. Check by opening `https://<your name>`.

The domains page says whether HTTPS for custom domains is switched on, and whether V routes the name to your
app. The name goes live only after your project has been deployed.

## Troubleshooting

- **Cloudflare:** set the record to **DNS only** (grey cloud), not Proxied (orange cloud). The proxy may stop the
  certificate.
- **CAA records:** if your domain has a CAA record, it must allow `letsencrypt.org`, or no certificate can be
  issued. No CAA record at all is fine.
- **TXT record not found:** check the exact name and value (no extra spaces or quotes), wait, then verify again.
- **Root or www:** if you want visitors on both, add both names in V. Pick one as the main address and redirect
  the other to it.
- **Still not working after an hour:** look up your name with a DNS checker. It should show a CNAME to
  `domains.buildonv.com` (or, for an ALIAS, the same addresses as `domains.buildonv.com`) and nothing else.

## Notes by DNS host

- **Cloudflare:** a CNAME at the root is flattened automatically, so a root CNAME to `domains.buildonv.com` works.
  Use DNS only (grey cloud).
- **GoDaddy:** no ALIAS record, and a CNAME on `@` cannot work. Use `www` and forwarding: see the steps below.
- **Namecheap:** supports ALIAS records (Advanced DNS) for the root.
- **DNSimple:** supports ALIAS records for the root.
- **Amazon Route 53:** use a CNAME for subdomains. Route 53 alias records cannot point at a name outside AWS,
  so for the root use `www` with a CNAME and a redirect (Route 53 has no redirect of its own).
- **Any other host:** check its help for ALIAS, ANAME or CNAME flattening. If it has none, use `www` and a
  redirect.

### GoDaddy, step by step

GoDaddy refuses a CNAME on `@` ("Record could not be added"). DNS allows no CNAME at the root, and GoDaddy has
no ALIAS. You do not need an IP address, and you should not use one. Use `www` plus forwarding. You do not
need to move your DNS to Cloudflare.

1. In V, add `www.example.com` (not `example.com`).
2. At GoDaddy open Domain Portfolio, your domain, **DNS**, **DNS Records**. GoDaddy usually already has a `www`
   CNAME. Edit that record so its value is `domains.buildonv.com`. Do not add a second `www` record.
3. Add the TXT record V shows, named `_v-challenge.www`. Then press **Verify** in V.
4. On the same DNS page open the **Forwarding** tab, then **Add Forwarding**. Forward `example.com` to
   `https://www.example.com`. Choose **Permanent (301)** and **Forward only**. Never choose "Forward with
   masking".
5. GoDaddy then sets the root's A record to its own forwarding servers and locks it. That is expected: leave it.
   To change it later, delete the forwarding first.
6. Wait. Changes usually work within an hour, and can take up to 48 hours. GoDaddy applies HTTPS to forwarded
   domains by itself. Test both `http://example.com` and `https://example.com`: both should land on
   `https://www.example.com`.

If GoDaddy says "Domain has some invalid records", look in the records list for a record marked invalid, for
example a CNAME you already tried on `@`. Fix or delete it. GoDaddy may refuse to save new records until then.

## For AI agents

`GET /v1/projects/{id}/domains` (Bearer token) returns each domain with `txt_name`, `txt_value`, `state`,
`serving` and `traffic`: `kind` (`apex`, `subdomain`, or `unsure`: give both the CNAME and the root options), `record` (`CNAME` or `ALIAS`), `target` (the name to
point at) and `https`. Adding, verifying and removing a domain need the owner signed in to the dashboard. Never
tell the owner to use an IP address.

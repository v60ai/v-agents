# Domains and imports

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: add a custom domain, import a database dump or files when moving a site
- Grant: `manage_domains` and `import_data`, never in the default four; only an approved device login gives them
- Calls: `POST /v1/projects/{id}/domains`, `POST /v1/domains/{id}/verify`, `GET /v1/domains/{id}/connect`, `DELETE /v1/domains/{id}`, the two import routes
- Errors: `403 plan_limit_reached`, `403 forbidden`, `413 import_too_large`
- Before this: Sign in once with step 1 of [start.md](start.md). The token file, the `base` check and the error format are the same as there.

## 9. Domains and imports (moving a site)

Moving a whole site (files, database, domain, DNS)? Follow [move.md](../../v-migrate/references/move.md). The routes need the grants named in step 1: `manage_domains` for `POST /v1/projects/{id}/domains` (`{"name":"www.example.com"}`; answer has `txt_name`, `txt_value`, `traffic`), `POST /v1/domains/{id}/verify` and `DELETE /v1/domains/{id}`; `import_data` for the two imports. Check the price first: `GET /v1/credits/pricing` and the plan; tell the owner what it costs before you spend anything.

At GoDaddy, and at any DNS host without ALIAS, the root cannot take a CNAME: add `www.<domain>` by CNAME and use the host's forwarding from the root to it (GoDaddy: Forwarding, Permanent (301), Forward only). Never an IP address.

One-click setup (Domain Connect, GoDaddy today): after adding `www.<domain>` or a subdomain, call `GET /v1/domains/{id}/connect` (`manage_domains`). A 200 `{provider, url, forwards_root}` gives a signed link: hand `url` to the owner to open (never log or store it). They approve at their DNS host, which adds the records (and, with `forwards_root`, the 301 from the root to www). Then call `POST /v1/domains/{id}/verify`. A 409 `connect_unavailable` means use the manual records; a 503 `connect_unreachable` means try again later or use them.

Guides: [custom-domains.md](custom-domains.md) (the owner's side), [migrate-data.md](../../v-migrate/references/migrate-data.md), [migrate-dns.md](../../v-migrate/references/migrate-dns.md).

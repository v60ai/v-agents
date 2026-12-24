# Recipes per source host

Part of [Move a website to V](move.md). Pick the section for where the site lives now. Common to all:
V serves a folder with `index.html` as a static site (no build, GET and HEAD only), runs a Docker app from a `Dockerfile` at the archive root
(the app must `EXPOSE` exactly one port), and can build some apps without a Dockerfile with Railpack when the admin setting is on (it needs `package.json`, `requirements.txt`, `go.mod`, `composer.json` or similar at the root; the app listens on `$PORT`, 8080).
V has a managed Postgres database and a Redis add-on. It has no managed MySQL or MongoDB.
Pack and deploy with [start.md](../../v-deploy/references/start.md) steps 2 to 4, add the `migration-version.txt` marker, and finish with the release check in the main guide.

## GitHub Pages

Static. The source repo is usually the answer.

1. Find the repo and the branch or folder Pages publishes (`gh-pages` branch, `docs/` folder, or a GitHub Actions workflow). Clone it.
2. Plain HTML: the folder with `index.html` is what you pack. A generator (Jekyll, Hugo, Eleventy, Astro, Vite): build it as the workflow does and pack the output folder (`_site`, `public`, `dist`).
   Set the site's base URL to `/` (project pages often use `/repo-name/`; that breaks on a domain root).
3. A `CNAME` file in the repo only belongs to GitHub: leave it out of the archive. Keep `404.html` as it is.
4. Deploy. When the domain moves, remove it from the repo's Pages settings only after V serves it (the owner does that, or you with their GitHub access).

## Netlify

Static, plus maybe functions, forms and redirects.

1. Clone the connected repo. Read `netlify.toml` and `_redirects` and `_headers`: the build command and the publish folder are there.
2. Build it and pack the publish folder. V does not read `_redirects` or `_headers`: for a single-page app add `spa = true` in `volo.toml` (`[static]` with `dir = "dist"`); real redirects need an app or a rewritten page.
3. Netlify Functions, Netlify Forms and Identity do not exist on V. Tell the owner which pages used them. Move forms to a form service (the owner picks), or run the functions inside a small Node app with a `Dockerfile`. Do not drop them silently.
4. Copy environment variables from the Netlify site settings with the owner (secrets only through `PUT .../env/{name}`).

## Vercel

1. Clone the connected repo. `vercel.json`, the framework and the output folder tell you what it is.
2. A static build (Vite, CRA, Astro static, plain HTML): build and pack the output folder. Next.js: `output: "export"` gives a static folder (`out`) if the app uses no server features.
   Otherwise it is a Node app: add a `Dockerfile` (`npm ci`, `npm run build`, `npm start`, `EXPOSE 3000`) and deploy that.
3. Vercel Functions in `api/`, Edge middleware, ISR and image optimization have no automatic equivalent. A Node app with a `Dockerfile` can run the same code. Tell the owner what changes.
4. Vercel Postgres, KV or Blob are separate services: for Postgres use the dump steps in [migrate-data.md](migrate-data.md); for KV use the Redis add-on (`PUT /v1/projects/{id}/addons/redis`) and move the values; for Blob download the files and import them as files.

## Cloudflare Pages

1. Clone the connected repo (or ask the owner for a project export). The dashboard build settings give the build command and output folder.
2. Static: build and pack the output. Pages Functions (`functions/` folder), Workers, D1, KV and R2 are Cloudflare-only: say which parts use them. A Node rewrite with a `Dockerfile` is possible for functions.
3. If the domain's DNS is on Cloudflare, you will change records there ([migrate-dns.md](migrate-dns.md)): turn the proxy off (DNS only, grey cloud) for the V records.

## A repo with a Node or Python app

1. Clone it. Find the start command, the port, the environment variables it needs and the services it talks to (database, Redis, storage).
2. Add a `Dockerfile` at the root if none exists: install dependencies from the lock file, build if needed, `EXPOSE` one port, run the start command as a non-root user, listen on `0.0.0.0` on that port. Or rely on Railpack if it is on (the `fix` of the failed deploy tells you).
3. Files the app writes (uploads, SQLite) must go to `/data`, which survives deploys. Add `RUN mkdir -p /data && chown <user> /data` if the app is not root.
4. Environment variables: list them from the old host, the owner gives the values you cannot see. Set them as secrets or variables ([start.md](../../v-deploy/references/start.md) step 6). `DATABASE_URL` is injected when the V database is running: do not set your own.
5. Database: Postgres is supported (move it with [migrate-data.md](migrate-data.md)); MySQL, MariaDB, MongoDB, SQLite as a main database need converting or staying outside V (migrate-data.md says how).
6. Background workers and cron jobs: a multi-service app (`volo.toml` or Compose, plan needed) can hold a worker. Run only one scheduler.

## WordPress

What V supports today: PHP apps in a Docker image, a managed Postgres database, a Redis add-on, and one persistent folder `/data`. V has no managed MySQL or MariaDB,
and WordPress needs MySQL or MariaDB. So a normal WordPress site (themes, plugins, posts in MySQL, uploads) cannot be moved as it is.
Be honest with the owner. Offer these, in this order:

1. **Static export (recommended if the site is mostly pages and posts).** Install a static-export plugin on the old WordPress (for example Simply Static or WP2Static), export the whole site as a zip,
   set the plugin's address to the final domain, unpack it and deploy the folder as a static site. What stops working: comments, search, logins, WooCommerce and forms that need PHP (use a form service). The owner keeps WordPress for editing and re-exports after each change: say so plainly.
2. **Rebuild** as a small static site or an app, if the owner wants to leave WordPress.
3. **Not movable yet** if the owner needs WooCommerce, memberships or plugins that need the database live: say plainly "this cannot move to V yet", keep the site where it is, and do not start a half move.

Never ask for the WordPress admin password in chat; the plugin runs inside the owner's own admin screen (give them the 3 clicks), or the owner uploads the zip to you.

## Wix, Squarespace, Webflow

These platforms do not let anyone download a complete working copy of a site, and their hosting cannot be moved. Say that honestly. Offer what exists:

- **Webflow:** the paid plans have "Export code" in the project settings: a zip of static HTML, CSS, JS and images. Forms, CMS collections, search and e-commerce do not come in the export (CMS items can be exported to CSV; pages for them are not in the zip unless the owner publishes them as static pages).
  Deploy the zip as a static site, and move forms to a form service.
- **Squarespace and Wix:** no export of the design or pages. Options: (a) rebuild the site on V from the owner's text and pictures (you can read the live pages and download the images the owner owns; ask what to keep), (b) keep the site where it is and only point the domain at it (this is not a move to V: say so), or (c) copy the pages as static HTML from the live site (a crawl of the public pages). Option c breaks forms, shops, members areas and scripts: show the owner the result before switching, and never switch without their yes.
- The domain: if it is registered at Wix or Squarespace, the DNS records are changed in that provider ([migrate-dns.md](migrate-dns.md)); the registration stays where it is.

Whatever the platform, tell the owner what will be lost before you start, and let them decide.

# Templates and starters: a website in seconds

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Errors: JSON `{"error":{"code","message","fix","request_id"}}`; the ones that matter are listed per route below
- Before this: for the starter flow sign in once with step 1 of [start.md](start.md) and create the project (step 2, then 2b to describe it)

## Fastest: a starter, five steps

Starters are plain static files at `https://buildonv.com/starters/<name>/`: `landing` (product or service), `portfolio` (person), `link-in-bio` (profile links), `shop`. V serves a folder with `index.html` as a static site: no Dockerfile, no build.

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

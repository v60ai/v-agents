# What V can run

## Static site

No Dockerfile is needed when `index.html` is in the root, or in `dist`, `build`, `public` or `out`. A
`volo.toml` with `[static]` and `dir = "site"` names another folder; add `spa = true` for a single-page app.
Only GET and HEAD work. Dotfiles (except `.well-known`) are not served, and a link in the archive fails the
deployment. With a `package.json`, `requirements.txt`, `go.mod` or similar in the root the upload counts as an
app, unless the built site is in `dist`, `build` or `out`.

## App with a Dockerfile

- A file named `Dockerfile` at the root, with exactly one `EXPOSE`d TCP port. The app listens on that port on
  `0.0.0.0`. V does not set `PORT`.
- No `VOLUME`. The image must be under 1 GiB.
- Files the app writes to `/data` are kept across deploys for a signed-in or claimed project; everything else is
  reset. A non-root app needs `RUN mkdir -p /data && chown <user> /data`.

## Size of an upload

- `deploy`: at most 8 MB and 500 files. A bigger app cannot be uploaded with this plugin, unless the user has a
  public image to deploy by digest (`deploy` with `image`).
- `guest_deploy`: at most 2 MB.

`files` takes text only. Images, fonts and other binary files go in `archive_base64`, a .tar.gz of the app.

## Leave out

`.env` files, keys, certificates, credential files, `.git` and installed dependencies such as `node_modules`.

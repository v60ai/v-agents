# File storage for the user's app

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: let the app you deploy store uploads (product photos, avatars, documents) and show them again. A container's own disk is wiped on every deploy; V keeps these files for the app.
- Grants: `update_settings` (in the default four) to make the app's files key; `deploy` to upload or delete from your side; `view_project` to list and read
- Calls: `POST /v1/projects/{id}/files/keys`, then from the app `PUT /v1/projects/{id}/files/{key}`, `GET`, `DELETE`, `GET /v1/projects/{id}/files?prefix=&cursor=`, `POST /v1/projects/{id}/files/{key}/url`
- Errors: `503 files_disabled` (the owner has not switched storage on yet), `413 file_too_large`, `402 storage_quota_exceeded`, `storage_limit_reached`, `storage_unpaid`, `409 too_many_files`, `files_keys_limit`, `422 invalid_file_key`, `file_key_reserved`, `404 file_not_found`
- Before this: sign in (step 1), create the project (step 2), [env.md](env.md) for how env reaches the app

## What you get

- Each project has a private folder of **objects**: a key such as `products/42/front.jpg`, the bytes and the content type you sent. Upload, replace, list, download and delete by key.
- **Public** objects (`?public=true`) get a stable address on V's files host that anyone can open: use it as the `src` of an image. **Private** objects are opened with a **signed link** that you make for a time you choose (1 hour by default).
- Plan storage per project: Free 100 MB, Starter 2 GB, Pro 20 GB (proposed; `GET .../files` shows the real numbers in `usage`). One file up to 25 MB. More storage is sold for credits (about 10 credits per GB and month, charged daily, 1 credit = 1 cent); with no credits the upload answers 402. Tell the owner before an app stores a lot.
- Files are not run: HTML, SVG, PDF and unknown types download instead of opening, so a user cannot host a page on V's address. Only PNG, JPEG, GIF, WebP, AVIF, MP4, WebM, MP3, OGG and WAV show inline.

## Steps

1. Ask the owner whether the app should store files (it costs credits above the plan). If the answer to any call is `files_disabled`, storage is not switched on for this server yet: say so, do not retry.
2. Make the app's **files key** and store it in the app's env in one call. The key is shown once; the call saves it as the secret `V_FILES_KEY` and the address as the variable `V_FILES_URL`. Never print the key back or write it into code.

```bash
(
  set -u
  base="https://buildonv.com"; name=my-app
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; id=$(cat "$dir/project-$name") || exit 1
  f=$(mktemp "${TMPDIR:-/tmp}/volo-f.XXXXXX") || exit 1
  code=$(curl -sS -X POST "$base/v1/projects/$id/files/keys" -H "Authorization: Bearer $(head -n1 "$dir/token")" \
    -H 'Content-Type: application/json' -d '{"set_env":true}' -o "$f" -w '%{http_code}')
  if [ "$code" = 200 ]; then jq -r '"key \(.prefix)... saved as V_FILES_KEY; upload address \(.url); applies on the next deploy"' "$f"
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null; fi
  rm -f "$f"
)
```

With the CLI: `v files keys new --set-env`. Then deploy again so the app sees `V_FILES_KEY` and `V_FILES_URL`.

3. In the app, upload with `PUT $V_FILES_URL/<key>` and `Authorization: Bearer $V_FILES_KEY`, the file as the body and its `Content-Type`. Do it **from the app's server**, never from the browser (the key would be in the page, and V refuses browser calls from other sites).

Node (18 or newer, no packages):

```js
// Store an uploaded image and return the address to put in <img src>.
export async function saveImage(id, bytes, contentType) {
  const key = `products/${id}/front.jpg`;
  const res = await fetch(`${process.env.V_FILES_URL}/${key}?public=true`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${process.env.V_FILES_KEY}`, "Content-Type": contentType },
    body: bytes,
  });
  if (!res.ok) throw new Error((await res.json()).error?.code ?? res.status);
  return (await res.json()).url; // https://files.buildonv.com/f/<project>/products/<id>/front.jpg
}

// A private file: make a link that works for 10 minutes.
export async function privateLink(key) {
  const res = await fetch(`${process.env.V_FILES_URL}/${key}/url`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.V_FILES_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ expires_in: 600 }),
  });
  return (await res.json()).url;
}
```

Python (standard library):

```python
import json, os, urllib.request

def save_image(product_id, data: bytes, content_type: str) -> str:
    key = f"products/{product_id}/front.jpg"
    req = urllib.request.Request(
        f"{os.environ['V_FILES_URL']}/{key}?public=true", data=data, method="PUT",
        headers={"Authorization": f"Bearer {os.environ['V_FILES_KEY']}", "Content-Type": content_type},
    )
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.load(res)["url"]  # keep it in your database next to the product
```

4. Store the returned `url` (public) or the **key** (private) in the app's database, not the signed link: it expires. List with `GET $V_FILES_URL?prefix=products/` (pages of up to 1000; pass `next_cursor` back as `cursor`). Delete a product's photo with `DELETE $V_FILES_URL/<key>`.
5. Check it: `v files put ./photo.jpg products/1/front.jpg --public` then open the printed address, or `v files ls`.

## Rules

- Keys: up to 512 bytes, `/` for folders, no `..`, no empty parts. They may not start with `keys/` or end with `/url`.
- Replace by uploading the same key again. A deleted project loses its files after the recovery window.
- A files key reaches this project's files only. Revoke a leaked one at once: `v files keys revoke ID` (`DELETE /v1/projects/{id}/files/keys/{key_id}`), make a new one, deploy again.
- 402 `storage_unpaid` means the credits could not pay for storage above the plan: reads and deletes still work; ask the owner to buy credits ([billing.md](billing.md)) or delete files.
- Files are served from their own host, with no cookie shared with V. Do not rely on a file being rendered as a page.

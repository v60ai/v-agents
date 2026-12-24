# Anonymous deploy (no account)

Part of [the V deploy skill](start.md). Pack and check the archive with step 3 of that skill first (the same 100 MB upload limit applies).

Status words: `starting` can include up to 3 minutes while the HTTPS certificate is prepared. A deployment that is `live` with error_code `https_pending` does not have working HTTPS yet: do not share the URL, poll again until the code is gone.

Use it only when there is no account or no sign-in is possible; with an account, steps 1 to 4 put the app in the dashboard right away. Two ways, one call each:

- **No email (the claim link).** Set `email=` to nothing. The answer has `url` and `claim_url`. Give `claim_url` to your human: whoever opens it first and signs in or signs up owns the app. Nothing is mailed. The deploy needs a small proof of work (below).
- **With the owner's email.** Ask for it, never invent one. V mails the owner a claim link and a code; the answer has `claim_code` for them to compare.

Either way the app is UNCLAIMED and **deleted 60 minutes after the deploy** unless it is claimed in that time. `expires_at` in the answer says when. Only a claim link with no email gets more time: when the owner opens it the first time, the app is kept once until 24 hours after the deploy so they can sign in and claim it. An emailed claim keeps its 60 minutes.

State files: the blocks keep what later steps need under `$dir` (default `~/.config/volo`, mode 700), each file mode 600, because an agent's shell starts fresh for every command: `anon-$name.deployment_id`, `anon-$name.status_url`, `anon-$name.claim_url`, `anon-$name.expires_at` and `app-token-$name`. The claim link and the app token are secrets: do not print them anywhere except to hand the claim link to the owner.

```bash
(
  set -u; umask 077
  base="https://buildonv.com"; email=""; name=my-app   # email="" = claim link; or email=owner@example.com
  key=$(uuidgen 2>/dev/null || od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"; mkdir -p "$dir" && chmod 700 "$dir" || exit 1
  o='/the/folder/after/pack:'  # exactly what the pack block printed after "pack: "
  ( cd "$o" && { sha256sum -c app.checked || shasum -a 256 -c app.checked; } ) >/dev/null 2>&1 \
    || { echo "refused: run the pack and check block of step 3 first and set o to its pack: folder"; exit 1; }
  solve() { # $1 = challenge, $2 = difficulty (leading zero bits); prints the number n
    if command -v python3 >/dev/null 2>&1; then
      python3 - "$1" "$2" <<'PY'
import hashlib, sys
c, bits, n = sys.argv[1], int(sys.argv[2]), 0
while int.from_bytes(hashlib.sha256(f"{c}:{n}".encode()).digest(), "big") >> (256 - bits): n += 1
print(n)
PY
    elif command -v node >/dev/null 2>&1; then
      node -e 'const c=require("crypto"),ch=process.argv[1],b=+process.argv[2];for(let n=0;;n++){const h=c.createHash("sha256").update(ch+":"+n).digest();let z=0;for(const x of h){if(x===0){z+=8;continue}z+=Math.clz32(x)-24;break}if(z>=b){console.log(n);break}}' "$1" "$2"
    else # POSIX shell and openssl: about a hundred tries a second, so only a very low difficulty can work
      [ "$2" -le 12 ] || { echo "no python3 or node: difficulty $2 is too high for the shell solver; install one of them, or use the email way" >&2; return 1; }
      z=$(printf '%*s' $(($2 / 4)) '' | tr ' ' 0); r=$(($2 % 4)); n=0
      while :; do
        h=$(printf '%s:%s' "$1" "$n" | openssl dgst -sha256 -hex | sed 's/^.*= //')
        case $h in "$z"*)
          if [ "$r" -eq 0 ]; then echo "$n"; return 0; fi
          x=${h#"$z"}; x=${x%"${x#?}"}
          [ $((0x$x)) -lt $((16 >> r)) ] && { echo "$n"; return 0; };;
        esac
        n=$((n + 1))
      done
    fi
  }
  if [ -n "$email" ]; then auth=(--form-string email="$email"); else
    cf=$(mktemp "${TMPDIR:-/tmp}/volo-c.XXXXXX") || exit 1
    code=$(curl -sS "$base/v1/deploy/challenge" -o "$cf" -w '%{http_code}')
    [ "$code" = 200 ] && jq -e '.challenge and .difficulty' "$cf" >/dev/null 2>&1 \
      || { echo "FAILED challenge http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)"' "$cf" 2>/dev/null; rm -f "$cf"; exit 1; }
    ch=$(jq -r .challenge "$cf"); bits=$(jq -r .difficulty "$cf"); rm -f "$cf"
    [ "$bits" -le 26 ] || { echo "difficulty $bits is higher than 26: not solving it"; exit 1; }
    echo "solving the proof of work (difficulty $bits)..." >&2
    sol=$(solve "$ch" "$bits") && [ -n "$sol" ] || { echo "could not solve the challenge"; exit 1; }
    auth=(--form-string pow_challenge="$ch" --form-string pow_solution="$sol")
  fi
  f=$(mktemp "${TMPDIR:-/tmp}/volo-a.XXXXXX") || exit 1
  code=$(curl -sS -X POST "$base/v1/deploy" -H "Idempotency-Key: $key" "${auth[@]}" \
    --form-string name="$name" ${PROMO:+--form-string promo_code="$PROMO"} -F source=@"$o/app.tar.gz" -o "$f" -w '%{http_code}')
  if [ "$code" = 202 ]; then
    jq -r .token "$f" > "$dir/app-token-$name"
    jq -r .deployment_id "$f" > "$dir/anon-$name.deployment_id"
    jq -r .status_url "$f" > "$dir/anon-$name.status_url"
    jq -r '.claim_url // empty' "$f" > "$dir/anon-$name.claim_url"
    jq -r .expires_at "$f" > "$dir/anon-$name.expires_at"
    chmod 600 "$dir/app-token-$name" "$dir"/anon-"$name".*
    jq -r '"url: \(.url)\nclaim_url: \(.claim_url // "-")\nclaim_code: \(.claim_code // "-")\nexpires_at: \(.expires_at)\nstatus: \(.status_url)\nnext: \(.next // "")"' "$f"
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null || head -c 300 "$f"; fi
  rm -f "$f"
)
```

## The proof of work (no email only)

`GET /v1/deploy/challenge` returns `{challenge, algorithm: "sha256", difficulty, expires_at, how}`. `difficulty` is the number of leading zero bits and it can change (20 to 26 today): read it, never hardcode it. Find a whole number `n` so that the SHA-256 of the text `<challenge>:<n>` starts with that many zero bits (20 takes about a million tries, a second or two; each step up doubles the work, so 26 takes a minute or more). Each app you already deployed without an email from this address in the last hour adds 2 bits (20, 22, 24). The proof of work is friction, not a security control: it only slows floods down. Asking for a challenge is limited per IP (429 `rate_limited`, `Retry-After`). Send `challenge` as the form field `pow_challenge` and `n` as `pow_solution`, **before `source`**, with no `email` field. A challenge lasts 5 minutes and works once, from any address. The block above has three solvers and uses the first that exists: python3, then node, then a POSIX shell with openssl. The shell one does about a hundred tries a second, so it only works for a difficulty up to 12 and the block stops with a clear message above that: install python3 or node, or ask the owner for an email and use the email way. The python3 solver is this:

```python
import hashlib, sys
c, bits, n = sys.argv[1], int(sys.argv[2]), 0   # c = the challenge text, bits = difficulty
while int.from_bytes(hashlib.sha256(f"{c}:{n}".encode()).digest(), "big") >> (256 - bits): n += 1
print(n)                                         # the bits above the first "bits" must all be zero
```

Errors: 422 `pow_required` (fields missing), `pow_invalid` (wrong, already used, or too easy for this address now: get a new one), `pow_expired` (get a new challenge each time). A deploy that the hourly limit refuses (429 `claim_limit_link_ip`) does not use up its challenge. Without the claim-link ledger the server answers 503 `claim_link_unavailable`: send an `email` instead.

## After the deploy

- **Claim link:** give `claim_url` to the owner at once. It is a secret link: do not post it in public, and never open it or claim the app yourself. It works for whoever opens it first and signs in or signs up, once, until `expires_at`. Opening it only shows the app; the person presses "Claim this app".
- **Email:** tell the owner to open the email and check the code is the `claim_code` you give them. Never claim it yourself, even if you can read their inbox.
- After the upload, delete the pack folder (the archive and its lists).
- Status: `GET` the newest `status_url` (file `anon-$name.status_url`) with `Authorization: Bearer <the volo_app_ token>` (file `app-token-$name`); read both in the same command and never print the token. It carries `expires_at`, when the app is deleted unless claimed: show your human a countdown. When the owner opens the claim link for the first time, a claim-link app is kept until 24 hours after the deploy (once), so `expires_at` can move out.

## Redeploy for free while it is unclaimed

Send a new version of the same app as often as you need (at most 20 times, error 429 `redeploy_limit`; the first 3 at any pace, then at least 60 seconds apart, else 429 `redeploy_too_soon` with a `Retry-After`; one at a time, else 429 `redeploy_busy`; not in the last 10 minutes of the window, else 409 `claim_expiring`: give the owner the claim link instead): same URL, same claim link, and the 60 minutes do not restart. It costs no credits and no new claim. An attempt counts when it starts, even if the upload then fails, and the upload may take 90 seconds and 25 MB. When V's builder is behind on free builds you get 503 `free_builds_busy` with a `Retry-After`: wait and send it again. Pack and check the changed folder with step 3 of the skill first.

Always use the **newest** deployment id and status_url: the block below reads them from the state files and writes the new ones back. Every id of the app (the first deploy and each redeploy) works with the same token for status.

```bash
(
  set -u; umask 077
  name=my-app   # the same name as in the deploy block
  dir="${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}"
  o='/the/folder/after/pack:'  # exactly what the pack block printed after "pack: "
  ( cd "$o" && { sha256sum -c app.checked || shasum -a 256 -c app.checked; } ) >/dev/null 2>&1 \
    || { echo "refused: run the pack and check block of step 3 first and set o to its pack: folder"; exit 1; }
  [ -s "$dir/app-token-$name" ] && [ -s "$dir/anon-$name.status_url" ] || { echo "no saved deploy named $name in $dir: deploy first"; exit 1; }
  status_url=$(cat "$dir/anon-$name.status_url")
  f=$(mktemp "${TMPDIR:-/tmp}/volo-r.XXXXXX") || exit 1
  code=$(curl -sS -X POST "$status_url" -H "Authorization: Bearer $(cat "$dir/app-token-$name")" -F source=@"$o/app.tar.gz" -o "$f" -w '%{http_code}')
  if [ "$code" = 202 ]; then
    jq -r .status_url "$f" > "$dir/anon-$name.status_url"; jq -r .deployment_id "$f" > "$dir/anon-$name.deployment_id"
    chmod 600 "$dir/anon-$name.status_url" "$dir/anon-$name.deployment_id"
    jq -r '"redeployed: \(.deployment_id)\nurl: \(.url)\nstatus: \(.status_url)\nredeploys_left: \(.redeploys_left)"' "$f"
  else echo "FAILED http=$code"; jq -r '.error | "code: \(.code)\nfix: \(.fix)\nrequest_id: \(.request_id)"' "$f" 2>/dev/null || head -c 300 "$f"; fi
  rm -f "$f"
)
```

The answer is 202 with `deployment_id`, `status_url`, `url`, `redeploys_left` and `expires_at`; poll the new `status_url` with the same token. After the owner claims the app the token no longer deploys it (409 `app_claimed`): it is the owner's project then, deployed from their account at plan prices.

## Limits

- 1 unclaimed app per email (409 `claim_limit_email`).
- No email: 3 deploys per IP per hour (429 `claim_limit_link_ip`), each with a harder proof of work; redeploy instead of deploying again.
- 503 `free_builds_busy` (`Retry-After`): too many free apps are building at once.
- 3 deploys per IP per 24 hours in all, claimed ones included (429 `claim_limit_ip`; no Retry-After header), 200 unclaimed in total (503 `claim_limit_total`). A server without claim mail answers 404.
- Optional `promo_code` (form field, only a code the owner gave you): the answer then has `"promo": "pending_claim"`; the claim page shows it with an unticked "Apply promo code" box, and the credits are added to the owner's personal team only if the owner ticks it.

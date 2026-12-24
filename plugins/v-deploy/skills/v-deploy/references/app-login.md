# Login for the user's app (V Login)

Part of the V skill: [start.md](start.md) (index of all capabilities).

- Use it to: add sign-in to the app you deploy on V, with no auth code of your own: V asks for the email, mails a 6-digit code and tells your backend who signed in
- Grant: `deploy` to turn it on, off or rotate (in the default four); reading needs the project in the token's scope
- Calls: `POST /v1/projects/{id}/app-auth`, then in your app `POST /v1/app-auth/{project}/token` and `GET /v1/app-auth/{project}/jwks.json`. CLI: `v auth enable`
- Errors: `503 app_auth_disabled` (V Login is switched off on this server: tell the owner, use the Postgres pattern at the end), `409 app_auth_already_enabled`, `422 invalid_redirect_uri`, `402 app_auth_mau_limit` or `credits_short`, `429 app_auth_daily_cap`
- Before this: sign in (step 1), create the project (step 2), [env.md](env.md).

Email sign-in only. Google sign-in is not built yet (next). The app keeps its own session cookie; V does not keep one for it.

## How it works

1. Your app sends the visitor to `https://buildonv.com/app-login/?project=<id>&redirect_uri=<url>&state=<random>`.
2. The visitor types an email and the 6 digits V mails (English or Arabic page).
3. V sends the browser back to `redirect_uri?code=...&state=...`.
4. Your **backend** posts the code with the client secret to `POST /v1/app-auth/{project}/token` and gets `{user:{id,email,created_at}, id_token}`. The code works once, for 5 minutes.
5. Check `id_token` (EdDSA, keys at `/jwks.json`), then set your own cookie.

`redirect_uri` must be https on this project's address or a verified custom domain; `http://localhost:PORT` works for development while the server allows it. Anything else is `422 invalid_redirect_uri`.

## Turn it on

```sh
TOKEN=$(sed -n 1p "${VOLO_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/volo}/token")
curl -sS -X POST https://buildonv.com/v1/projects/$PROJECT_ID/app-auth -H "Authorization: Bearer $TOKEN" | jq 'del(.client_secret)'
# or: v auth enable --project $PROJECT_ID
```

The answer has the secret once (the command above hides it). V already writes three values into the project env, so you never copy the secret: `V_AUTH_CLIENT_ID`, `V_AUTH_CLIENT_SECRET` (a secret) and `V_AUTH_ISSUER`. **Deploy again** so the app sees them (env.md). `V_AUTH_ISSUER` is `https://buildonv.com/v1/app-auth/<project>`: add `/token` or `/jwks.json` to it. Also set `SESSION_SECRET` (env.md step 6, a long random value).

Other calls: `GET /v1/projects/{id}/app-auth` (status, users, MAU), `POST .../rotate-secret` (old secret dies at once; redeploy), `DELETE .../app-auth` (off; users are kept), `GET .../app-auth/users?limit=&after=`, `DELETE .../app-auth/users/{uid}`. CLI: `v auth status|enable|disable|rotate|users|remove-user`.

## Node (Express, Node 20+, no packages beyond express)

```js
import express from "express";
import { randomBytes, createHmac, createPublicKey, verify, timingSafeEqual } from "node:crypto";

const {
  V_AUTH_CLIENT_ID: AUD,
  V_AUTH_CLIENT_SECRET: SECRET,
  V_AUTH_ISSUER: ISS,
  SESSION_SECRET,
} = process.env;
const ORIGIN = process.env.PUBLIC_URL; // https://your-app.example (set it as a variable)
const app = express();
const b64 = (s) => Buffer.from(s, "base64url");
const sign = (v) => createHmac("sha256", SESSION_SECRET).update(v).digest("base64url");
const cookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie ?? "")
      .split("; ")
      .filter(Boolean)
      .map((c) => [c.split("=")[0], c.slice(c.indexOf("=") + 1)]),
  );
const setCookie = (res, name, value, age) =>
  res.append(
    "Set-Cookie",
    `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${age}`,
  );

app.get("/login", (req, res) => {
  const state = randomBytes(16).toString("base64url");
  setCookie(res, "login_state", state, 600);
  const u = new URL("/app-login/", ISS);
  u.searchParams.set("project", ISS.split("/").pop());
  u.searchParams.set("redirect_uri", `${ORIGIN}/auth/callback`);
  u.searchParams.set("state", state);
  res.redirect(u.toString());
});

async function idToken(token) {
  const [h, p, s] = token.split(".");
  const head = JSON.parse(b64(h));
  const { keys } = await (await fetch(`${ISS}/jwks.json`)).json(); // cache this for 5 minutes in real use
  const jwk = keys.find((k) => k.kid === head.kid);
  if (head.alg !== "EdDSA" || !jwk) throw new Error("bad key");
  if (!verify(null, Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: "jwk" }), b64(s)))
    throw new Error("bad signature");
  const c = JSON.parse(b64(p));
  if (c.iss !== ISS || c.aud !== AUD || c.exp < Date.now() / 1000) throw new Error("bad claims");
  return c;
}

app.get("/auth/callback", async (req, res) => {
  const { code, state } = req.query;
  if (!code || !state || state !== cookies(req).login_state)
    return res.status(400).send("Sign-in failed. Start again.");
  const r = await fetch(`${ISS}/token`, {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
    body: JSON.stringify({ code, redirect_uri: `${ORIGIN}/auth/callback` }),
  });
  if (!r.ok) return res.status(401).send("Sign-in failed. Start again.");
  const claims = await idToken((await r.json()).id_token);
  const body = `${claims.sub}.${Math.floor(Date.now() / 1000) + 14 * 86400}`;
  setCookie(res, "sid", `${body}.${sign(body)}`, 14 * 86400);
  res.redirect("/");
});

export function user(req) {
  // the signed-in user id (usr_...) or null
  const [sub, exp, sig] = (cookies(req).sid ?? "").split(".");
  const ok =
    sig &&
    sig.length === sign(`${sub}.${exp}`).length &&
    timingSafeEqual(Buffer.from(sig), Buffer.from(sign(`${sub}.${exp}`)));
  return ok && Number(exp) > Date.now() / 1000 ? sub : null;
}
app.listen(process.env.PORT ?? 8080);
```

Keep your own table keyed by `sub` (the stable `usr_...` id) for the user's data; `email` is verified by V.

## Python (Flask, `pip install flask pyjwt[crypto] requests`)

```python
import os, time, hmac, hashlib, secrets, urllib.parse
import jwt, requests
from flask import Flask, request, redirect, make_response, abort

AUD, SECRET, ISS = os.environ["V_AUTH_CLIENT_ID"], os.environ["V_AUTH_CLIENT_SECRET"], os.environ["V_AUTH_ISSUER"]
ORIGIN, KEY = os.environ["PUBLIC_URL"], os.environ["SESSION_SECRET"].encode()
app = Flask(__name__)
jwks = jwt.PyJWKClient(ISS + "/jwks.json", cache_keys=True)  # keys are cached

def sign(v): return hmac.new(KEY, v.encode(), hashlib.sha256).hexdigest()

@app.get("/login")
def login():
    state = secrets.token_urlsafe(16)
    q = urllib.parse.urlencode({"project": ISS.rsplit("/", 1)[1], "redirect_uri": ORIGIN + "/auth/callback", "state": state})
    origin = "{0.scheme}://{0.netloc}".format(urllib.parse.urlparse(ISS))
    resp = make_response(redirect(f"{origin}/app-login/?{q}"))
    resp.set_cookie("login_state", state, max_age=600, httponly=True, secure=True, samesite="Lax")
    return resp

@app.get("/auth/callback")
def callback():
    code, state = request.args.get("code"), request.args.get("state")
    if not code or not state or not hmac.compare_digest(state, request.cookies.get("login_state", "")):
        abort(400)
    r = requests.post(ISS + "/token", headers={"Authorization": f"Bearer {SECRET}"},
                      json={"code": code, "redirect_uri": ORIGIN + "/auth/callback"}, timeout=10)
    if not r.ok: abort(401)
    token = r.json()["id_token"]
    claims = jwt.decode(token, jwks.get_signing_key_from_jwt(token).key,
                        algorithms=["EdDSA"], audience=AUD, issuer=ISS)
    body = f"{claims['sub']}.{int(time.time()) + 14 * 86400}"
    resp = make_response(redirect("/"))
    resp.set_cookie("sid", f"{body}.{sign(body)}", max_age=14 * 86400, httponly=True, secure=True, samesite="Lax")
    return resp

def current_user():  # the usr_... id or None
    sub, _, rest = request.cookies.get("sid", "").partition(".")
    exp, _, sig = rest.partition(".")
    ok = sig and hmac.compare_digest(sig, sign(f"{sub}.{exp}")) and int(exp or 0) > time.time()
    return sub if ok else None
```

## Limits and price (read `GET /v1/projects/{id}/app-auth` for the live numbers)

- Monthly active users included by plan (proposed: Free 100, Starter 1000, Pro 10,000). Over it, each new block of 100 costs credits (`credits_per_100_mau_over`; 0 means sign-in stops at the limit: `402 app_auth_mau_limit`). `402 credits_short`: top up (billing.md).
- Sign-in mails per day per project by plan (`429 app_auth_daily_cap`). Each address: 5 code requests an hour, 5 wrong tries per code.
- Tell the owner before you turn it on if the plan is Free and the app may have many visitors.

## Do not

- Never put the client secret in browser code, a URL, a log or a commit. It is only for `/token`, from your server.
- Never trust `email` from the browser: only from the checked `id_token` or the `/token` answer.
- Never skip the `state` check or the `iss`, `aud`, `exp` checks.

## Without V Login

If `app_auth_disabled`, the app can carry its own login in the project's Postgres (database.md): scrypt or argon2 hashes, random session tokens stored hashed, CSRF check, rate limit on sign-in. Password reset and verification mail need app-email.md.

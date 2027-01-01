// `login` (the device login, as `v login` does it) and `logout`. The device code and the token are
// never printed, and a server answer is used only when it has the expected shape.
import { setTimeout as sleep } from "node:timers/promises";
import { RUN, userAgent } from "./agent.mjs";
import { CliError, fromReply, unexpected } from "./errors.mjs";
import { json, send } from "./http.mjs";
import { TOKEN, checkWritable, envTokenSet, removeLogin, savedLogin, saveLogin } from "./token.mjs";

const CODE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_WAIT = 15 * 60;
const SLOW_DOWN = 5;
// A passing network or server trouble does not throw away a login the person may be approving.
const FAILURES = 3;

const STILL_WINS =
  "VOLO_TOKEN is set and still wins over the saved login; unset it to use this one.";
const AGAIN = `run \`${RUN} login\` again`;

const post = (api, path, doc) =>
  send(`${api}${path}`, {
    method: "POST",
    headers: { "user-agent": userAgent(), accept: "application/json" },
    body: json(doc),
  });

/** The approval page: this API's own `/device`, with nothing but the code in the query. */
function page(value, api, query) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw unexpected();
  }
  const ours = url.origin === api && url.pathname === "/device" && url.search === query;
  if (!ours || url.username || url.password || url.hash) throw unexpected();
  return url.href;
}

async function start(api) {
  const agent = process.env.VOLO_AGENT?.trim().toLowerCase() ?? "";
  const body = /^[a-z0-9-]{1,40}$/.test(agent) ? { agent } : {};
  const reply = await post(api, "/v1/auth/device", body);
  if (reply.status !== 200) throw fromReply(reply);
  const doc = reply.body ?? {};
  const positive = (n) => Number.isInteger(n) && n > 0;
  const codes = [doc.device_code, doc.user_code];
  if (!codes.every((c) => typeof c === "string" && CODE.test(c))) throw unexpected();
  if (!positive(doc.expires_in) || !positive(doc.interval)) throw unexpected();
  const url = doc.verification_uri_complete
    ? page(doc.verification_uri_complete, api, `?code=${doc.user_code}`)
    : page(doc.verification_uri, api, "");
  return {
    device: doc.device_code,
    user: doc.user_code,
    url,
    expires: Math.min(doc.expires_in, MAX_WAIT),
    interval: doc.interval,
  };
}

/** Only the documented codes are read: an answer that could echo a code is never relayed. */
function refused(reply) {
  const code = reply.body?.error?.code;
  if (reply.status === 400 && code === "access_denied") {
    return new CliError("input", code, "the device login was denied", AGAIN);
  }
  if (reply.status === 400 && code === "expired_token") {
    return new CliError("input", code, "the device login expired", AGAIN);
  }
  if (reply.status === 429) {
    const wait = reply.retryAfter;
    return new CliError(
      "rate_limited",
      "rate_limited",
      "the device login was rate limited",
      wait === undefined ? "wait before trying again" : `retry after ${wait} seconds`,
    );
  }
  if (reply.status >= 400 && reply.status < 500) {
    return new CliError("input", "input", "the server refused the device login", AGAIN);
  }
  if (reply.status === 200) return unexpected();
  return new CliError("unavailable", "unavailable", "the login service is unavailable", AGAIN);
}

/** The token once approved, or null to keep waiting (`slower` when asked to). */
async function poll(api, device) {
  const reply = await post(api, "/v1/auth/device/token", { device_code: device });
  if (reply.status === 200) {
    const { access_token: token, token_type: type } = reply.body ?? {};
    const bearer = typeof type === "string" && type.toLowerCase() === "bearer";
    if (bearer && typeof token === "string" && TOKEN.test(token)) return { token };
    throw unexpected();
  }
  const code = reply.status === 400 ? reply.body?.error?.code : undefined;
  if (code === "authorization_pending") return { token: null };
  if (code === "slow_down") return { token: null, slower: true };
  throw refused(reply);
}

async function approved(api, login) {
  const deadline = Date.now() + login.expires * 1000;
  let interval = login.interval;
  let failures = 0;
  while (Date.now() + interval * 1000 < deadline) {
    await sleep(interval * 1000);
    let answer;
    try {
      answer = await poll(api, login.device);
    } catch (e) {
      failures += 1;
      if (!["network", "unavailable"].includes(e.kind) || failures >= FAILURES) throw e;
      continue;
    }
    failures = 0;
    if (answer.token) return answer.token;
    if (answer.slower) interval += SLOW_DOWN;
  }
  throw new CliError("unavailable", "unavailable", "login was not approved in time", AGAIN);
}

export async function login(opts, { api, warn }) {
  checkWritable();
  const started = await start(api);
  // On stderr, also with --json: stdout stays one document and the person still has to see this.
  warn(`To sign in, open ${started.url} and check the code is ${started.user}`);
  const minutes = Math.ceil(started.expires / 60);
  warn(`Waiting for the approval (the code lasts about ${minutes} min)...`);
  saveLogin(await approved(api, started), api);
  const data = { logged_in: true };
  const lines = [`Signed in. \`${RUN} deploy --project <id or name>\` deploys to your account.`];
  if (envTokenSet()) {
    data.volo_token_set = true;
    lines.push(STILL_WINS);
  }
  return { data, lines };
}

const ACCOUNT = "the account page on V, under Agents and CLI logins";

/** Ends the token on V. True when this call ended it, false when it was dead already. */
async function revoke(api, token) {
  const reply = await send(`${api}/v1/token`, {
    method: "DELETE",
    headers: {
      "user-agent": userAgent(),
      accept: "application/json",
      authorization: `Bearer ${token}`,
    },
  });
  if (reply.status === 204) return true;
  const e = fromReply(reply);
  if (reply.status === 401 && e.code === "session_invalid") return false;
  throw e;
}

/** As `v logout`: the token dies on V first and the file goes only then, so a failure never leaves
 * a live token nobody remembers. VOLO_TOKEN is left alone: something else set it and holds it. */
export async function logout(opts, { api }) {
  const data = { logged_out: true, revoked: false };
  const lines = [];
  let token;
  try {
    token = savedLogin(api);
  } catch (e) {
    if (!["login_outdated", "login_damaged"].includes(e.code)) throw e;
    removeLogin();
    data.note = `The saved login could not be used and is removed. If it still works, end it on ${ACCOUNT}.`;
    lines.push(data.note);
  }
  if (token) {
    try {
      data.revoked = await revoke(api, token);
    } catch (e) {
      // Nothing the server says is shown here: it could repeat the token.
      throw new CliError(
        e.kind ?? "other",
        "logout_failed",
        "V could not be told to end this login, so you are still signed in",
        `run \`${RUN} logout\` again, or end it on ${ACCOUNT}`,
      );
    }
    removeLogin();
    lines.push(
      data.revoked
        ? "Signed out. This login no longer works anywhere."
        : "Signed out. This login had already ended on V.",
    );
  } else if (lines.length === 0) {
    lines.push("There was no saved login on this machine.");
  }
  if (envTokenSet()) {
    data.volo_token_set = true;
    lines.push("VOLO_TOKEN is still set, so commands here are still signed in with it.");
  }
  return { data, lines };
}

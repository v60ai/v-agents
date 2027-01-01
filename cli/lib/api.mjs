// The calls of the no-account flow (https://buildonv.com/anonymous-deploy.md) and their retries.
// A first deploy is repeated only when it surely created nothing: a second app is never made
// because an answer was lost.
import { setTimeout as sleep } from "node:timers/promises";
import { userAgent } from "./agent.mjs";
import { CliError, fromReply, unexpected } from "./errors.mjs";
import { form, send } from "./http.mjs";
import { MAX_DIFFICULTY, solve } from "./pow.mjs";
import { LIMITS } from "./walk.mjs";

const TRIES = 4;
const WAIT_CAP = 60;
// Refusals that only mean "later" (an earlier version still building, a busy builder): waited out
// without a word, for about five minutes.
const LATER = ["redeploy_too_soon", "redeploy_busy", "free_builds_busy"];
const LATER_MS = 5 * 60_000;
const UPLOAD = 5 * 60_000;
// Refusals that come before anything is stored or queued.
const NOTHING_DONE = [
  "deploy_busy",
  "free_builds_busy",
  "rate_limited",
  "pow_expired",
  "pow_invalid",
];
const REDEPLOY_WAIT = ["redeploy_busy", "redeploy_too_soon", "free_builds_busy", "deploy_busy"];

/** The API address: https, or plain http for this machine only. */
export function origin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new CliError("usage", "usage", "--api is not a URL", "use https://buildonv.com");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new CliError("usage", "usage", "--api must use https", "use https://buildonv.com");
  }
  return url.origin;
}

const string = (doc, key) => {
  if (typeof doc?.[key] !== "string" || !doc[key]) throw unexpected();
  return doc[key];
};

export function client(api, { env = process.env, note = () => {} } = {}) {
  const base = { "user-agent": userAgent(env), accept: "application/json" };
  const call = (path, opts = {}) =>
    send(`${api}${path}`, { ...opts, headers: { ...base, ...opts.headers } });
  // `since` is when the call began: "later" is bounded by time, other trouble by tries.
  const giveUp = (tries, failure, since) =>
    (LATER.includes(failure.code) ? Date.now() - since >= LATER_MS : tries >= TRIES) ||
    (failure.retryAfter ?? 0) > WAIT_CAP;
  const pause = async (tries, failure) => {
    const seconds = failure.retryAfter ?? 2 * tries;
    if (!LATER.includes(failure.code)) note(`${failure.message}; trying again in ${seconds} s...`);
    await sleep(seconds * 1000);
  };

  /** A read: safe to repeat after any network error, 429 or 5xx. */
  async function get(path, headers) {
    const since = Date.now();
    for (let tries = 1; ; tries++) {
      let failure;
      try {
        const reply = await call(path, { headers });
        if (reply.status === 200 && reply.body) return reply.body;
        failure = reply.status === 200 ? unexpected() : fromReply(reply);
      } catch (e) {
        failure = e;
      }
      const again = ["network", "rate_limited", "unavailable"].includes(failure.kind);
      if (!again || giveUp(tries, failure, since)) throw failure;
      await pause(tries, failure);
    }
  }

  /** The server's upload limits; the compiled ones when it cannot be asked. */
  async function limits() {
    const doc = await call("/v1/settings/public")
      .then((r) => r.body?.platform ?? {})
      .catch(() => ({}));
    const n = (key, fallback, unit = 1) =>
      Number.isInteger(doc[key]) && doc[key] > 0 ? doc[key] * unit : fallback;
    return {
      packed: n("uploads.max_source_mb", LIMITS.packed, 1048576),
      unpacked: n("uploads.max_unpacked_mb", LIMITS.unpacked, 1048576),
      entries: n("uploads.max_entries", LIMITS.entries),
      redeploy: n("unclaimed.redeploy_max_mb", 25 * 1048576, 1048576),
    };
  }

  /** A new challenge, solved: each attempt needs its own. */
  async function proof() {
    const doc = await get("/v1/deploy/challenge");
    const challenge = string(doc, "challenge");
    const bits = doc.difficulty;
    if (!Number.isInteger(bits) || bits < 0) throw unexpected();
    if (bits > MAX_DIFFICULTY) {
      throw new CliError(
        "unavailable",
        "pow_too_hard",
        `the server asks for a proof of work over difficulty ${MAX_DIFFICULTY}`,
        "wait an hour, or deploy with --email <the owner's address>",
      );
    }
    return [
      ["pow_challenge", challenge],
      ["pow_solution", await solve(challenge, bits)],
    ];
  }

  async function deploy({ archive, size, name, email, key }) {
    const lost = (why) =>
      new CliError(
        "network",
        "deploy_outcome_unknown",
        `the upload was sent but no usable answer came back (${why}), so the app may or may not exist`,
        "do not deploy again at once: wait a few minutes; an unclaimed app is deleted after 60 minutes",
      );
    const since = Date.now();
    for (let tries = 1; ; tries++) {
      const auth = email ? [["email", email]] : await proof();
      const body = form([...auth, ["name", name]], archive, size);
      const headers = { "idempotency-key": key };
      let reply;
      let failure;
      try {
        reply = await call("/v1/deploy", { method: "POST", headers, body, timeout: UPLOAD });
      } catch (e) {
        if (e.sent) throw lost(e.message);
        failure = e;
      }
      if (reply?.status === 202) {
        const doc = reply.body;
        const whole = ["deployment_id", "project_id", "url", "token", "expires_at"];
        if (!whole.every((k) => typeof doc?.[k] === "string" && doc[k])) {
          throw lost("the answer could not be read");
        }
        return doc;
      }
      if (reply) {
        failure = fromReply(reply);
        if (!NOTHING_DONE.includes(failure.code)) {
          throw [500, 502, 504].includes(reply.status) ? lost(`HTTP ${reply.status}`) : failure;
        }
      }
      if (giveUp(tries, failure, since)) throw failure;
      await pause(tries, failure);
    }
  }

  /** The same app each time, so a lost answer can be repeated without making a second app. */
  async function redeploy({ id, token, archive, size, key }) {
    const headers = { authorization: `Bearer ${token}`, "idempotency-key": key };
    const path = `/v1/deployments/${encodeURIComponent(id)}`;
    const since = Date.now();
    let others = 0;
    for (;;) {
      let failure;
      try {
        const body = form([], archive, size);
        const reply = await call(path, { method: "POST", headers, body, timeout: UPLOAD });
        if (reply.status === 202) {
          for (const k of ["deployment_id", "url"]) string(reply.body, k);
          return reply.body;
        }
        failure = fromReply(reply);
        if (!REDEPLOY_WAIT.includes(failure.code)) throw failure;
      } catch (e) {
        if (e.kind !== "network" && !REDEPLOY_WAIT.includes(e.code)) throw e;
        failure = e;
      }
      // Waits for an earlier build do not use up the tries a lost network gets.
      if (!LATER.includes(failure.code)) others += 1;
      if (giveUp(others, failure, since)) throw failure;
      await pause(Math.max(others, 1), failure);
    }
  }

  const status = (id, token) =>
    get(`/v1/deployments/${encodeURIComponent(id)}`, { authorization: `Bearer ${token}` });

  return { get, limits, deploy, redeploy, status };
}

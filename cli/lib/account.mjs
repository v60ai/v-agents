// The signed-in calls: the team's projects, the upload to one and its deployments. The token is
// only ever here as the Authorization header, and is cut out of any server text.
import { setTimeout as sleep } from "node:timers/promises";
import { client } from "./api.mjs";
import { RUN, userAgent } from "./agent.mjs";
import { CliError, clean, fromReply, unexpected } from "./errors.mjs";
import { form, send } from "./http.mjs";

const PAGES = 20;
const TRIES = 3;
const WAIT_CAP = 60;
const UPLOAD = 5 * 60_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CURSOR = /^[A-Za-z0-9_.=~-]{1,256}$/;

const project = (doc) => {
  if (typeof doc?.id !== "string" || !ID.test(doc.id)) throw unexpected();
  return { id: doc.id, name: clean(doc.name ?? doc.id, 100) };
};

export function account(api, { token, fromEnv }, note) {
  const http = client(api, { note });
  const auth = { authorization: `Bearer ${token}` };

  function safe(e) {
    if (!(e instanceof CliError)) return e;
    const cut = (text) => text?.replaceAll(token, "[token]");
    [e.message, e.code, e.fix] = [cut(e.message), cut(e.code), cut(e.fix)];
    e.also = e.also.map((o) => ({ code: cut(o.code), message: cut(o.message), fix: cut(o.fix) }));
    if (e.missing) e.missing = JSON.parse(cut(JSON.stringify(e.missing)));
    if (e.kind === "auth") {
      const how = fromEnv
        ? "VOLO_TOKEN is being used: check it or unset it."
        : `If the saved login is old or revoked, run \`${RUN} login\` again.`;
      e.fix = [e.fix, how].filter(Boolean).join(" ");
    }
    return e;
  }

  const get = (path) =>
    http.get(path, auth).catch((e) => {
      throw safe(e);
    });

  /** By id or name, as the `v` CLI looks one up. */
  async function find(spec) {
    let cursor;
    for (let page = 0; page < PAGES; page++) {
      const doc = await get(`/v1/projects${cursor ? `?cursor=${cursor}` : ""}`);
      if (!Array.isArray(doc.projects)) throw unexpected();
      const found = doc.projects.find((p) => p?.id === spec || p?.name === spec);
      if (found) return project(found);
      cursor = doc.next_cursor;
      if (!cursor) break;
      if (typeof cursor !== "string" || !CURSOR.test(cursor)) throw unexpected();
    }
    throw new CliError(
      "not_found",
      "not_found",
      `no project "${clean(spec, 100)}"`,
      `check the name or id on ${api}/projects/, where a new project is made too`,
    );
  }

  const byId = async (id) => project(await get(`/v1/projects/${encodeURIComponent(id)}`));

  async function deployments(id) {
    const doc = await get(`/v1/projects/${id}/deployments`);
    if (!Array.isArray(doc.deployments)) throw unexpected();
    return doc.deployments.filter((d) => typeof d?.id === "string" && ID.test(d.id));
  }

  async function once(id, { archive, size }, key) {
    const headers = { ...auth, "user-agent": userAgent(), "idempotency-key": key };
    const reply = await send(`${api}/v1/projects/${id}/deployments`, {
      method: "POST",
      headers: { ...headers, accept: "application/json" },
      body: form([], archive, size),
      timeout: UPLOAD,
    });
    if (reply.status !== 202) throw fromReply(reply);
    const doc = reply.body;
    const whole = ["deployment_id", "url"].every((k) => typeof doc?.[k] === "string" && doc[k]);
    if (!whole || !ID.test(doc.deployment_id)) throw unexpected();
    return doc;
  }

  /** One key for every try, so a lost answer cannot deploy twice. */
  async function upload(id, packed, key) {
    let first;
    for (let tries = 1; ; tries++) {
      try {
        return await once(id, packed, key);
      } catch (e) {
        // The server will not reuse the key of a try it could not queue: the first error is real.
        if (e.code === "idempotency_key_unusable" && first) throw safe(first);
        const again =
          ["network", "unavailable", "rate_limited"].includes(e.kind) ||
          e.code === "deploy_starting";
        if (!again || tries >= TRIES || (e.retryAfter ?? 0) > WAIT_CAP) throw safe(e);
        first ??= e;
        const seconds = Math.max(e.retryAfter ?? 0, 2 * tries);
        note(`${safe(e).message}; trying again in ${seconds} s...`);
        await sleep(seconds * 1000);
      }
    }
  }

  return { limits: http.limits, find, byId, deployments, upload };
}

// `deploy`, `redeploy` and `status`.
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { CliError, clean } from "./errors.mjs";
import { RUN } from "./agent.mjs";
import { cleanup, pack, refuseListed } from "./pack.mjs";
import { login } from "./token.mjs";
import { sourceRoot } from "./walk.mjs";
import { checkHttps, deploymentFailed, waitLive } from "./wait.mjs";

const TTL_NOTE = "an unclaimed app is deleted at expires_at unless the owner claims it";

const noApp = () =>
  new CliError(
    "not_found",
    "no_saved_app",
    "no saved app for this folder on this machine",
    "run it in the folder you deployed, pass --id, or deploy first",
  );

export const BUILDING =
  "Putting it online. This usually takes a few minutes, longer when V is busy.";

/** A claim link with no email: its first open keeps the app until 24 hours after the deploy. Over
 * 90 minutes left means that happened, so hours are what a person reads. */
function keepByLink(left, link) {
  const hours = Math.floor(left / 60);
  if (left > 90) {
    return `To keep it, open this link and create a free account or sign in. You have about ${hours} ${hours === 1 ? "hour" : "hours"}: ${link}`;
  }
  return `To keep it, open this link within ${left} minutes, or it is deleted. Opening it keeps the app until 24 hours after it went online, so you have time to sign in or create a free account (no card): ${link}`;
}

/** The words for the person, the same as in skill.md: the address, and the claim link while unclaimed. */
function said(app, { state, claimed, expires_at = app.expires_at, claim_code }) {
  const lines = [state === "live" ? `Your app is live: ${clean(app.url)}` : BUILDING];
  if (claimed || !(app.claim_url || claim_code)) return lines;
  const left = Math.max(1, Math.floor((Date.parse(expires_at) - Date.now()) / 60000)) || 1;
  lines.push(
    app.claim_url
      ? keepByLink(left, clean(app.claim_url))
      : `To keep it, open the email from V and sign in within ${left} minutes (code ${clean(claim_code)}).`,
  );
  return lines;
}

const inAccount = () =>
  new CliError(
    "conflict",
    "app_claimed",
    "This app is in your account now, so sign in to deploy it.",
    `run \`${RUN} login\`, then \`${RUN} deploy --project <id or name>\`; or use --new for a separate app`,
  );

/** Remembered, since the server stops answering the app token some days after the claim. */
const keepClaimed = (state, app) => state.markClaimed(app).catch(() => {});

const SKIPPED_MAX = 50;

/** Says what is left out. With --json it goes into the result and into the error (`pending`). */
function leftOut(skipped, { json, note, pending }) {
  if (skipped.length === 0) return;
  if (json) {
    pending.skipped = skipped
      .slice(0, SKIPPED_MAX)
      .map((s) => ({ path: clean(s.path, 200), reason: s.why }));
    pending.skipped_total = skipped.length;
  }
  const shown = skipped.slice(0, 15).map((s) => clean(s.path, 120));
  const more = skipped.length > 15 ? ` and ${skipped.length - 15} more` : "";
  note(`left out: ${shown.join(", ")}${more} (--dry-run lists all, --include sends one)`);
}

export async function packNoting(root, include, limits, ctx) {
  const skipped = [];
  try {
    const packed = await pack(root, include, limits, skipped);
    for (const e of ctx.json ? [] : packed.entries) {
      if (e.isDir || !/\.sqlite3?$/i.test(e.rel)) continue;
      const path = clean(e.rel, 120);
      ctx.note(`note: sending the database file ${path} (list it in .voloignore to leave it out)`);
    }
    return packed;
  } finally {
    leftOut(skipped, ctx);
  }
}

/** The server's notes about a deploy it accepted: shown, and kept in the `--json` document. */
export function serverWarnings(made, ctx) {
  const list = made.warnings;
  if (!Array.isArray(list) || !list.every((w) => typeof w === "string")) return;
  if (list.length === 0) return;
  ctx.pending.warnings = list.slice(0, 50).map((w) => clean(w));
  for (const w of ctx.pending.warnings) ctx.note(`warning: ${w}`);
}

const NO_ACCOUNT = `You are signed in, but this app is made without an account; \`${RUN} deploy --project <id or name>\` deploys to your account.`;

/** A login this API would take. A broken one changes nothing about a no-account deploy. */
function signedIn(api) {
  try {
    return login(api) !== null;
  } catch {
    return false;
  }
}

/** Waits for live. A failed build keeps the saved app: a redeploy is free and keeps its link. */
async function finish(app, opts, ctx) {
  if (opts["no-wait"]) return { state: "queued", https_verified: false };
  try {
    return await waitLive({
      client: ctx.client,
      api: ctx.api,
      id: app.deployment_id,
      token: app.token,
      url: app.url,
      timeout: opts.timeout,
    });
  } catch (e) {
    if (e.kind === "deploy_failed") {
      e.fix = `${e.fix}: run \`${RUN} redeploy\`; if that answers not_found, \`${RUN} deploy --new\``;
    }
    throw e;
  }
}

export async function deploy(opts, ctx) {
  const { api, client, state, note } = ctx;
  const root = await sourceRoot(opts.dir);
  await state.check();
  const earlier = await state.find({ api, dir: root });
  // The same folder is the same app: a new app would use up the address's limit on new apps.
  if (earlier && !opts.new) {
    if (earlier.claimed) throw inAccount();
    if (Date.parse(earlier.expires_at) > Date.now()) return redeploy(opts, ctx);
    // The saved time is over: the server says whether it was claimed, extended or deleted.
    const got = await client.status(earlier.deployment_id, earlier.token).catch((e) => {
      if (e.code !== "not_found") throw e;
    });
    if (got?.claimed) {
      await keepClaimed(state, earlier);
      throw inAccount();
    }
    // Opening the claim link moves the time: still alive, so it is the same app.
    if (Date.parse(got?.expires_at) > Date.now()) {
      await state.save({ ...earlier, expires_at: got.expires_at });
      return redeploy(opts, ctx);
    }
  }
  const limits = await client.limits();
  const packed = await packNoting(root, opts.include, limits, ctx);
  refuseListed(packed);
  if (signedIn(api)) {
    ctx.pending.account_note = NO_ACCOUNT;
    note(NO_ACCOUNT);
  }
  note(BUILDING);
  const made = await client.deploy({
    archive: packed.archive,
    size: packed.size,
    name: (opts.name ?? basename(root)).slice(0, 100),
    email: opts.email,
    key: randomUUID(),
  });
  cleanup();
  const claim = made.claim_url ? { claim_url: made.claim_url } : { claim_code: made.claim_code };
  const app = {
    api,
    dir: root,
    deployment_id: made.deployment_id,
    project_id: made.project_id,
    token: made.token,
    url: made.url,
    expires_at: made.expires_at,
    ...claim,
  };
  Object.assign(ctx.pending, {
    url: made.url,
    deployment_id: made.deployment_id,
    expires_at: made.expires_at,
    ...claim,
  });
  serverWarnings(made, ctx);
  try {
    await state.save(app);
  } catch (e) {
    ctx.pending.warning = `${e.message}: redeploy and status will not work for this app`;
    note(ctx.pending.warning);
  }
  const result = await finish(app, opts, ctx);
  const next = typeof made.next === "string" ? clean(made.next, 600) : TTL_NOTE;
  const data = { ...ctx.pending, ...result, project_id: made.project_id, next };
  return { data, lines: said(app, { ...result, claim_code: made.claim_code }) };
}

export async function redeploy(opts, ctx) {
  const { api, client, state, note } = ctx;
  const root = await sourceRoot(opts.dir);
  await state.check();
  const saved = await state.find({ api, dir: root, id: opts.id });
  if (!saved) throw noApp();
  // In the error too: a refusal or a failed build must not lose the link.
  if (saved.claim_url) ctx.pending.claim_url = saved.claim_url;
  const limits = await client.limits();
  const redeployLimits = { ...limits, packed: limits.redeploy };
  const packed = await packNoting(root, opts.include, redeployLimits, ctx);
  refuseListed(packed);
  note(BUILDING);
  const made = await client
    .redeploy({
      id: saved.deployment_id,
      token: saved.token,
      archive: packed.archive,
      size: packed.size,
      key: randomUUID(),
    })
    .catch(async (e) => {
      if (e.code !== "app_claimed") throw e;
      await keepClaimed(state, saved);
      delete ctx.pending.claim_url; // used up
      throw inAccount();
    });
  cleanup();
  const app = {
    ...saved,
    deployment_id: made.deployment_id,
    url: made.url,
    expires_at: made.expires_at ?? saved.expires_at,
  };
  Object.assign(ctx.pending, {
    url: app.url,
    deployment_id: app.deployment_id,
    expires_at: app.expires_at,
  });
  serverWarnings(made, ctx);
  await state.save(app).catch((e) => {
    ctx.pending.warning = `${e.message}: status will show the earlier version`;
    note(ctx.pending.warning);
  });
  const result = await finish(app, opts, ctx);
  const data = { ...ctx.pending, ...result, redeploys_left: made.redeploys_left };
  if (result.claimed) delete data.claim_url;
  return { data, lines: said(app, result) };
}

export async function status(opts, ctx) {
  const { api, client, state } = ctx;
  const root = await sourceRoot(opts.dir);
  const app = await state.find({ api, dir: root, id: opts.id });
  if (!app) throw noApp();
  Object.assign(ctx.pending, { url: app.url, deployment_id: app.deployment_id });
  let result;
  try {
    if (opts.wait) {
      result = await finish(app, opts, ctx);
    } else {
      const got = await client.status(app.deployment_id, app.token);
      if (["failed", "stopped", "removed"].includes(got.state)) throw deploymentFailed(got);
      const check = got.state === "live" ? await checkHttps(app.url, api) : null;
      // "live" is never said before HTTPS verifies.
      const shown = check && !check.https_verified ? "https_pending" : String(got.state);
      const claimed = got.claimed === true;
      result = { ...check, state: shown, claimed, expires_at: got.expires_at ?? null };
    }
  } catch (e) {
    if (e.code === "not_found") {
      e.fix = "the app may have been deleted: an unclaimed app lives 60 minutes; deploy again";
    }
    throw e;
  }
  const data = { ...ctx.pending, ...result };
  if (data.claimed) await keepClaimed(state, app);
  if (app.claim_url && !data.claimed) data.claim_url = app.claim_url;
  return { data, lines: said(app, { ...data, expires_at: data.expires_at ?? app.expires_at }) };
}

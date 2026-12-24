// `deploy`, `redeploy` and `status`.
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { CliError, clean } from "./errors.mjs";
import { RUN } from "./agent.mjs";
import { cleanup, pack, refuseListed } from "./pack.mjs";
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

async function packNoting(root, include, limits, ctx) {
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
      note: ctx.note,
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
  if (earlier && !opts.new && Date.parse(earlier.expires_at) > Date.now()) {
    ctx.pending.url = earlier.url;
    throw new CliError(
      "conflict",
      "already_deployed",
      `this folder already has an app: ${earlier.url}`,
      `use \`${RUN} redeploy\` to update it, or \`${RUN} deploy --new\` for a second app`,
    );
  }
  const limits = await client.limits();
  const packed = await packNoting(root, opts.include, limits, ctx);
  refuseListed(packed);
  note(`uploading ${packed.entries.length} entries, ${packed.size} bytes...`);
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
  try {
    await state.save(app);
  } catch (e) {
    ctx.pending.warning = `${e.message}: redeploy and status will not work for this app`;
    note(ctx.pending.warning);
  }
  // A person reads the link as soon as it exists: a killed wait must not lose it.
  if (!ctx.json && made.claim_url) {
    ctx.print(`url: ${clean(made.url)} (not live yet)`);
    ctx.print(`claim link (secret, shown once, for the owner only): ${clean(made.claim_url)}`);
    ctx.print(`expires: ${clean(made.expires_at)} (${TTL_NOTE})`);
    delete ctx.pending.claim_url;
  }
  const result = await finish(app, opts, ctx);
  const next = typeof made.next === "string" ? clean(made.next, 600) : TTL_NOTE;
  const data = { ...ctx.pending, ...result, project_id: made.project_id, next };
  const lines = [
    result.state === "live"
      ? `live: ${clean(made.url)} (HTTPS verified)`
      : `accepted, not live yet: ${clean(made.url)} (run \`${RUN} status --wait\`)`,
    ...(made.claim_code ? [`claim code in the owner's email: ${clean(made.claim_code)}`] : []),
    ...(made.claim_url ? [] : [`expires: ${clean(made.expires_at)} (${TTL_NOTE})`]),
    `next: ${next}`,
  ];
  return { data, lines };
}

export async function redeploy(opts, ctx) {
  const { api, client, state, note } = ctx;
  const root = await sourceRoot(opts.dir);
  await state.check();
  const saved = await state.find({ api, dir: root, id: opts.id });
  if (!saved) throw noApp();
  const limits = await client.limits();
  const redeployLimits = { ...limits, packed: limits.redeploy };
  const packed = await packNoting(root, opts.include, redeployLimits, ctx);
  refuseListed(packed);
  note(`uploading ${packed.entries.length} entries, ${packed.size} bytes...`);
  const made = await client.redeploy({
    id: saved.deployment_id,
    token: saved.token,
    archive: packed.archive,
    size: packed.size,
    key: randomUUID(),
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
  await state.save(app).catch((e) => {
    ctx.pending.warning = `${e.message}: status will show the earlier version`;
    note(ctx.pending.warning);
  });
  const result = await finish(app, opts, ctx);
  const data = { ...ctx.pending, ...result, redeploys_left: made.redeploys_left };
  const lines = [
    result.state === "live"
      ? `redeployed, live: ${clean(app.url)} (HTTPS verified)`
      : `redeploy accepted, not live yet: ${clean(app.url)} (run \`${RUN} status --wait\`)`,
    `free redeploys left: ${Number(made.redeploys_left) || 0}`,
    `expires: ${clean(app.expires_at)}`,
  ];
  return { data, lines };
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
      result = { ...check, state: shown, expires_at: got.expires_at ?? null };
    }
  } catch (e) {
    if (e.code === "not_found") {
      e.fix = "the app may have been deleted: an unclaimed app lives 60 minutes; deploy again";
    }
    throw e;
  }
  const data = { ...ctx.pending, ...result };
  const lines = [
    `state: ${clean(data.state, 20)}`,
    `url: ${clean(app.url)}`,
    `expires: ${data.expires_at ? clean(data.expires_at) : "not set"}`,
  ];
  return { data, lines };
}

// `deploy` and `status` for a project of the signed-in account. The folder is remembered in
// buildonv.json (`account: true`), not in the folder itself: a cloned repository must not be able
// to say which project of yours gets its code. `claimed: true` makes an older version of this tool
// refuse such a folder instead of making a second app.
import { randomUUID } from "node:crypto";
import { account } from "./account.mjs";
import { RUN } from "./agent.mjs";
import { packNoting, serverWarnings } from "./deploy.mjs";
import { CliError, clean } from "./errors.mjs";
import { cleanup, refuseListed } from "./pack.mjs";
import { login } from "./token.mjs";
import { sourceRoot } from "./walk.mjs";
import { checkHttps, deploymentFailed, waitLive } from "./wait.mjs";

export const notSignedIn = () =>
  new CliError(
    "auth",
    "not_signed_in",
    "you are not signed in",
    `run \`${RUN} login\` (or set VOLO_TOKEN)`,
  );

function session(ctx) {
  const who = login(ctx.api);
  if (!who) throw notSignedIn();
  return account(ctx.api, who, ctx.note);
}

/** The project this folder deployed to, as the server knows it now. */
async function linked(client, saved) {
  try {
    return await client.byId(saved.project_id);
  } catch (e) {
    if (e.kind !== "not_found" && e.kind !== "input") throw e;
    throw new CliError(
      "not_found",
      "link_stale",
      "the project this folder deployed to is not one you can see",
      "pass --project <id or name>, or --new for a separate app without an account",
    );
  }
}

// A project name as the server would store it, as `v` turns a name into one.
const slug = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");

/** The status of one deployment, in the shape `waitLive` reads. */
const watching = (client, project, note) => ({
  seen: "",
  async status(id) {
    const row = (await client.deployments(project)).find((d) => d.id === id);
    if (!row) {
      throw new CliError("not_found", "not_found", "no such deployment in this project");
    }
    // A build can take half an hour: say what it waits for, each time that changes.
    const state = clean(row.state, 20);
    if (state !== this.seen) note(`The deployment is ${state}.`);
    this.seen = state;
    return row;
  },
});

async function wait(client, project, ctx, { id, url, timeout }) {
  try {
    const watch = watching(client, project.id, ctx.note);
    const got = await waitLive({ client: watch, api: ctx.api, id, url, timeout });
    delete got.claimed;
    return got;
  } catch (e) {
    if (e.kind === "deploy_failed") {
      e.fix = `${e.fix.replace(/\.$/, "")}; the build log is on the project's page (${ctx.api}/projects/); then run \`${RUN} deploy\` again`;
    }
    // By name of the project, so that it works from any folder.
    if (e.kind === "wait_timeout") {
      e.fix = `it is still going on V: run \`${RUN} status --project ${project.id} --wait\` to keep waiting, and do not deploy again`;
    }
    throw e;
  }
}

const BUILDING = "Uploading and building. An app with several services can take many minutes.";

const said = (url, state, project) => [
  state === "live"
    ? `Your app is live: ${clean(url)}`
    : `Queued: ${clean(url)} (\`${RUN} status --project ${project.id} --wait\` says when it is live)`,
];

export async function deployProject(opts, ctx, saved) {
  const { api, state, note } = ctx;
  const client = session(ctx);
  const root = await sourceRoot(opts.dir);
  await state.check();
  const packed = await packNoting(root, opts.include, await client.limits(), ctx);
  refuseListed(packed);
  const project = opts.project ? await client.find(opts.project) : await linked(client, saved);
  if (!opts.project && opts.name !== undefined && slug(opts.name) !== project.name) {
    throw new CliError(
      "input",
      "input",
      `this folder deploys to project ${project.name}; --name would not rename it`,
      "use --project to deploy elsewhere",
    );
  }
  const link = { api, dir: root, project_id: project.id, account: true, claimed: true };
  const remember = (more) =>
    state.save({ ...link, ...more }).catch((e) => {
      ctx.pending.warning = `${e.message}: this folder may not be remembered, so pass --project next time`;
      note(ctx.pending.warning);
    });
  // Before the upload, so that a refused or lost one is tried again in the same project.
  await remember({});
  Object.assign(ctx.pending, { project_id: project.id, project_name: project.name });
  note(BUILDING);
  const made = await client.upload(project.id, packed, randomUUID());
  cleanup();
  const { deployment_id, url } = made;
  Object.assign(ctx.pending, { url, deployment_id });
  await remember({ deployment_id, url });
  serverWarnings(made, ctx);
  const result = opts["no-wait"]
    ? { state: "queued", https_verified: false }
    : await wait(client, project, ctx, { id: deployment_id, url, timeout: opts.timeout });
  return { data: { ...ctx.pending, ...result }, lines: said(url, result.state, project) };
}

export async function statusProject(opts, ctx, saved) {
  const client = session(ctx);
  const project = opts.project ? await client.find(opts.project) : await linked(client, saved);
  const rows = await client.deployments(project.id);
  const row = opts.id ? rows.find((d) => d.id === opts.id) : rows[0];
  if (!row) {
    throw new CliError(
      "not_found",
      "not_found",
      "no such deployment in this project",
      `deploy with \`${RUN} deploy --project ${project.id}\``,
    );
  }
  const url = String(row.url ?? "");
  Object.assign(ctx.pending, {
    project_id: project.id,
    project_name: project.name,
    url,
    deployment_id: row.id,
  });
  let result;
  if (opts.wait) {
    result = await wait(client, project, ctx, { id: row.id, url, timeout: opts.timeout });
  } else {
    if (["failed", "stopped", "removed"].includes(row.state)) throw deploymentFailed(row);
    const check = row.state === "live" ? await checkHttps(url, ctx.api) : null;
    const shown = check && !check.https_verified ? "https_pending" : clean(row.state, 20);
    result = { ...check, state: shown };
  }
  const data = { ...ctx.pending, ...result, serving: row.serving === true };
  const lines =
    result.state === "live" ? said(url, "live") : [`${clean(result.state, 20)}: ${clean(url)}`];
  return { data, lines };
}

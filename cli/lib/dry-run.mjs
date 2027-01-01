// `--dry-run`: packs the folder to show what would be sent, then removes the archive. It makes no
// network call and writes no saved state.
import { basename } from "node:path";
import { CliError, EXIT, clean } from "./errors.mjs";
import { cleanup, pack, refuseListed } from "./pack.mjs";
import { notSignedIn } from "./project.mjs";
import { login } from "./token.mjs";
import { sourceRoot } from "./walk.mjs";

/** The project a real run would go to, as far as this machine knows, or undefined. */
function target(opts, saved) {
  if (opts.project) return `<id of ${clean(opts.project, 100)}>`;
  return saved?.account && !opts.new ? saved.project_id : undefined;
}

/** The refusal the real run would give from what is on this machine, or null. */
async function refusal(opts, packed, { api, state }, project) {
  if (project) {
    if (!opts.project && opts.email !== undefined) {
      return new CliError(
        "usage",
        "usage",
        "this folder deploys to a project; --email does not apply",
      );
    }
    try {
      if (!login(api)) return notSignedIn();
      refuseListed(packed);
    } catch (e) {
      return e;
    }
    return null;
  }
  if (opts.command === "redeploy" && !(await state.find({ api, dir: packed.root, id: opts.id }))) {
    return new CliError("not_found", "no_saved_app", "no saved app for this folder");
  }
  if (opts.command === "deploy" && !opts.new) {
    const saved = await state.find({ api, dir: packed.root });
    if (saved?.claimed) {
      return new CliError("conflict", "app_claimed", "This app is in your account now.");
    }
  }
  try {
    refuseListed(packed);
  } catch (e) {
    return e;
  }
  return null;
}

export async function dryRun(opts, { api, state }) {
  if (opts.command === "status") {
    const app = await state.find({ api, dir: await sourceRoot(opts.dir), id: opts.id });
    const project = target(opts, app);
    if (project) {
      const would = `GET ${api}/v1/projects/${project}/deployments`;
      return { data: { dry_run: true, would }, lines: [`would call: ${would}`] };
    }
    const id = opts.id ?? app?.deployment_id;
    const would = id ? `GET ${api}/v1/deployments/${id}` : "nothing: no saved app for this folder";
    return { data: { dry_run: true, would }, lines: [`would call: ${would}`] };
  }
  const packed = await pack(opts.dir, opts.include);
  const files = packed.entries.filter((e) => !e.isDir).map((e) => e.rel);
  cleanup();
  // A deploy of a folder that already has an app updates it; past its saved time the server is
  // asked whether the app is still there, which a dry run does not do.
  const id = opts.command === "redeploy" ? opts.id : undefined;
  const saved = await state.find({ api, dir: packed.root, id });
  const project = target(opts, saved);
  const earlier = opts.new || project ? undefined : saved;
  const create = [
    ...(opts.email ? [] : [`GET ${api}/v1/deploy/challenge`]),
    `POST ${api}/v1/deploy`,
  ];
  const update = `POST ${api}/v1/deployments/<saved id> (the saved app of this folder)`;
  let would = [update];
  if (project) would = [`POST ${api}/v1/projects/${project}/deployments`];
  else if (opts.command === "deploy" && !earlier) would = create;
  else if (opts.command === "deploy" && !(Date.parse(earlier.expires_at) > Date.now())) {
    would = [
      `GET ${api}/v1/deployments/${earlier.deployment_id}`,
      `${update} if it is still unclaimed, else a new app`,
    ];
  }
  const name = opts.name ?? basename(packed.root);
  const data = {
    dry_run: true,
    command: opts.command,
    folder: packed.root,
    name,
    would,
    files,
    archive_bytes: packed.size,
    skipped: packed.skipped,
    gitignored: packed.listed,
  };
  const refused = await refusal(opts, packed, { api, state }, project);
  if (refused) data.would_refuse = { code: refused.code, message: refused.message };
  const lines = [
    "dry run: nothing was sent",
    `folder: ${packed.root}`,
    `name: ${name}`,
    `would send ${files.length} files, ${packed.size} bytes packed:`,
    ...files.map((f) => `  ${f}`),
    packed.skipped.length ? "left out:" : "left out: nothing",
    ...packed.skipped.map((s) => `  ${s.path} (${s.why})`),
    ...(refused
      ? [`would refuse (${refused.code}): ${refused.message}`]
      : [`would call: ${would.join(", then ")}`]),
  ];
  return { data, lines, exit: refused ? EXIT[refused.kind] : 0 };
}

// Which way a command goes: to a project of the account (`--project`, or a folder that last
// deployed to one), or the no-account flow. A saved login alone changes nothing.
import { login, logout } from "./auth.mjs";
import * as anonymous from "./deploy.mjs";
import { CliError } from "./errors.mjs";
import { deployProject, statusProject } from "./project.mjs";
import { sourceRoot } from "./walk.mjs";

export { login, logout };

const folder = async (opts, ctx, id) =>
  ctx.state.find({ api: ctx.api, dir: await sourceRoot(opts.dir), id });

export async function deploy(opts, ctx) {
  if (opts.project) return deployProject(opts, ctx);
  const saved = await folder(opts, ctx);
  if (!saved?.account || opts.new) return anonymous.deploy(opts, ctx);
  if (opts.email !== undefined) {
    throw new CliError(
      "usage",
      "usage",
      "this folder deploys to a project of your account, so --email does not apply",
      "leave --email out, or add --new for a separate app without an account",
    );
  }
  return deployProject(opts, ctx, saved);
}

export async function redeploy(opts, ctx) {
  if (opts.project) return deployProject(opts, ctx);
  const saved = await folder(opts, ctx, opts.id);
  return saved?.account ? deployProject(opts, ctx, saved) : anonymous.redeploy(opts, ctx);
}

export async function status(opts, ctx) {
  if (opts.project) return statusProject(opts, ctx);
  let saved = await folder(opts, ctx, opts.id);
  // An id this machine did not save, in a folder that deploys to a project, is looked up there.
  if (!saved && opts.id) {
    const own = await folder(opts, ctx);
    if (own?.account) saved = own;
  }
  return saved?.account ? statusProject(opts, ctx, saved) : anonymous.status(opts, ctx);
}

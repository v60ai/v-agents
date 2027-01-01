// Runs one command and prints its result or error. Returns the exit code.
import { client, origin } from "./api.mjs";
import { RUN, VERSION } from "./agent.mjs";
import { HELP, parse } from "./args.mjs";
import * as commands from "./commands.mjs";
import { dryRun } from "./dry-run.mjs";
import { CliError, clean } from "./errors.mjs";
import { cleanup } from "./pack.mjs";
import { store } from "./state.mjs";

const print = (line) => process.stdout.write(`${line}\n`);
const warn = (line) => process.stderr.write(`${line}\n`);

/** `pending` holds what must not be lost when a later step fails: the URL and the claim link. */
function report(error, json, pending) {
  const e =
    error instanceof CliError
      ? error
      : new CliError("other", "error", clean(error?.message ?? error));
  if (json) {
    const { code, message, fix, missing, failure } = e;
    const also = e.also.length > 0 ? e.also : undefined;
    warn(JSON.stringify({ error: { code, message, fix, also, missing, failure }, ...pending }));
    return e.exit;
  }
  for (const one of [e, ...e.also]) {
    warn(`error: ${one.message}`);
    if (one.fix) warn(`fix: ${one.fix}`);
  }
  if (e.report) warn(`\n${e.report}\n`);
  for (const [key, value] of Object.entries(pending)) {
    // Warnings were already printed, one a line, when the server sent them.
    if (key !== "warnings") warn(`${key}: ${clean(value)}`);
  }
  return e.exit;
}

export async function main(argv) {
  const json = argv.includes("--json");
  const pending = {};
  let command;
  const stopped = () =>
    ["login", "logout"].includes(command)
      ? `run \`${RUN} ${command}\` again`
      : `run \`${RUN} status\` to see whether the app was made before deploying again`;
  const stop = (signal, code) =>
    process.on(signal, () => {
      cleanup();
      const why = new CliError("other", "interrupted", `stopped by ${signal}`, stopped());
      report(why, json, pending);
      process.exit(code);
    });
  stop("SIGINT", 130);
  stop("SIGTERM", 143);
  stop("SIGHUP", 129);
  try {
    const opts = parse(argv);
    if (opts.version) {
      print(VERSION);
      return 0;
    }
    command = opts.command;
    if (opts.help) {
      process.stdout.write(HELP);
      return 0;
    }
    const api = origin(opts.api ?? "https://buildonv.com");
    // With --json, stderr holds only the error document.
    const note = json ? () => {} : (line) => warn(clean(line, 1000));
    const ctx = { api, json, note, warn, print, pending, state: store() };
    let done;
    if (opts["dry-run"]) {
      done = await dryRun(opts, ctx);
    } else {
      ctx.client = client(api, { note });
      done = await commands[opts.command](opts, ctx);
    }
    print(json ? JSON.stringify(done.data) : done.lines.join("\n"));
    return done.exit ?? 0;
  } catch (e) {
    return report(e, json, pending);
  } finally {
    cleanup();
  }
}

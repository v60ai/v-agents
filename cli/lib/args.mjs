// The command line.
import { parseArgs } from "node:util";
import { RUN } from "./agent.mjs";
import { CliError } from "./errors.mjs";

export const HELP = `buildonv: deploy an app to V (https://buildonv.com) without an account.

Usage: nothing is installed, so write this before each command:
  ${RUN}

  deploy   [folder] [--name my-app] [--email owner@example.com] [--new]
  redeploy [folder] [--id dep_...]        (deploy does the same in a folder deployed before)
  status   [folder] [--id dep_...] [--wait]

The folder (default: this one) needs a Dockerfile that EXPOSEs one port and listens on it (V does
not set PORT), a Compose file, volo.toml, a project file (package.json, requirements.txt, go.mod,
...) or an index.html.

A new app is unclaimed and is DELETED 60 minutes after the deploy unless its owner claims it.
Without --email you get a claim link: give it to the owner, never open it.
With --email V mails the owner; only use an address the owner gave you.

Options:
  --name <name>     app name (default: the folder name)
  --email <email>   the owner's address instead of a claim link
  --new             make a second app instead of updating this folder's app
  --id <id>         the deployment to redeploy or check (default: the folder's last one)
  --include <path>  send a file left out by default or named by .gitignore (repeatable)
  --no-wait         return once the upload is accepted
  --wait            status: wait until live
  --timeout <s>     how long to wait (default 1500)
  --dry-run         show what would be sent; no network, nothing saved; a non-zero exit when the
                    folder or this machine's saved apps would make the real run refuse
  --json            one JSON document: the result on stdout or the error on stderr, no progress;
                    deploy and redeploy list what was left out (skipped, first 50, skipped_total)
  --api <url>       another server (https; http only for localhost)
  -h, --help        this text
  -v, --version     the version

Left out by default: .git, node_modules, .env files, private keys and secret files, .npmrc that holds
a token, .ssh, .aws and the like. A secret under another name is not recognised: check with
--dry-run. A file that .gitignore names is not sent without --include (dist, build, out and public
folders are). .voloignore leaves out more (names and * ? patterns; no ! or **).

Set VOLO_AGENT=<your agent's name> to tell V which agent is deploying. The app token is kept in
~/.config/volo/buildonv.json (mode 0600; VOLO_CONFIG_DIR moves it) and is never printed.

Exit codes: 0 ok, 1 other, 2 usage, 3 input, 4 not found, 5 unavailable, 6 network, 7 conflict,
8 rate limited, 9 deploy failed, 10 wait timeout, 11 auth, 12 payment.
`;

const OPTIONS = {
  name: { type: "string" },
  email: { type: "string" },
  new: { type: "boolean" },
  id: { type: "string" },
  include: { type: "string", multiple: true },
  "no-wait": { type: "boolean" },
  wait: { type: "boolean" },
  timeout: { type: "string" },
  "dry-run": { type: "boolean" },
  json: { type: "boolean" },
  api: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

const usage = (message) => new CliError("usage", "usage", message, `run \`${RUN} --help\``);

export function parse(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (e) {
    throw usage(e.message);
  }
  const { values, positionals } = parsed;
  const [command, dir = ".", ...extra] = positionals;
  if (values.help || values.version) return { ...values, command };
  if (!["deploy", "redeploy", "status"].includes(command)) {
    throw usage(command ? `unknown command: ${command}` : "say deploy, redeploy or status");
  }
  if (extra.length > 0) throw usage("only one folder can be given");
  const timeout = values.timeout === undefined ? 1500 : Number(values.timeout);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 3600) {
    throw usage("--timeout is a whole number of seconds, 1 to 3600");
  }
  if (values.email !== undefined && !/^[^\s@]+@[^\s@]+$/.test(values.email)) {
    throw usage("--email is not an email address");
  }
  return { ...values, command, dir, timeout, include: values.include ?? [] };
}

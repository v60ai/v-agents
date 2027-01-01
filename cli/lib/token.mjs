// The account's login token: the same file and format as the `v` CLI and skills/sign-in.md. Line 1
// the token, line 2 the API origin that issued it; folder 0700, file 0600, replaced by rename.
// The writes are synchronous, so a signal cannot leave half a file or a temporary one behind.
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fchmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { RUN } from "./agent.mjs";
import { CliError, clean } from "./errors.mjs";
import { configDir } from "./state.mjs";

export const TOKEN = /^volo_tok_[A-Za-z0-9_-]{1,128}$/;

const path = (env) => join(configDir(env), "token");

const unusable = (what, why) =>
  new CliError(
    "other",
    "state_unusable",
    `cannot ${what} the saved login (${why})`,
    "set VOLO_CONFIG_DIR to a folder this user can write",
  );

const envToken = (env) => env.VOLO_TOKEN?.trim() ?? "";

export const envTokenSet = (env = process.env) => envToken(env) !== "";

/** The saved file's two lines, or null when there is none. */
function saved(env) {
  let text;
  try {
    text = readFileSync(path(env), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw unusable("read", e.code);
  }
  const [token = "", origin = ""] = text.split("\n").map((line) => line.trim());
  return token ? { token, origin } : null;
}

/**
 * `{token, fromEnv}` to send to `api`, or null when signed out. `VOLO_TOKEN` wins and goes to the
 * configured API, because the caller set both; the saved token goes only to the origin on line 2.
 */
export function login(api, env = process.env) {
  const named = envToken(env);
  if (named) {
    if (TOKEN.test(named)) return { token: named, fromEnv: true };
    throw new CliError(
      "input",
      "bad_token",
      "VOLO_TOKEN is not a login token (volo_tok_...)",
      `unset VOLO_TOKEN, or run \`${RUN} login\``,
    );
  }
  const token = savedLogin(api, env);
  return token && { token, fromEnv: false };
}

/** The saved token, only for the origin that issued it; null when there is none. */
export function savedLogin(api, env = process.env) {
  const file = saved(env);
  if (!file) return null;
  if (!file.origin) {
    throw new CliError(
      "input",
      "login_outdated",
      "the saved login was made by an older version and has no API address; it is not sent anywhere",
      `run \`${RUN} login\` again`,
    );
  }
  if (file.origin !== api) {
    throw new CliError(
      "input",
      "api_mismatch",
      `the saved login was issued by another API than ${api}; the token is not sent there`,
      `run it again with --api ${clean(file.origin, 200)}, or \`${RUN} login\` on this API`,
    );
  }
  if (!TOKEN.test(file.token)) {
    throw new CliError(
      "input",
      "login_damaged",
      "the saved login is damaged; it is not sent anywhere",
      `run \`${RUN} login\` again`,
    );
  }
  return file.token;
}

function ownerOnly(env) {
  const dir = configDir(env);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (e) {
    throw unusable("write", e.code);
  }
  try {
    chmodSync(dir, 0o700);
  } catch {
    // A folder this user does not own keeps its mode; the file is still 0600.
  }
}

function writePrivate(file, text) {
  const temp = `${file}.${randomBytes(6).toString("hex")}`;
  try {
    const fd = openSync(temp, "wx", 0o600);
    try {
      fchmodSync(fd, 0o600);
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, file);
  } catch (e) {
    rmSync(temp, { force: true });
    throw unusable("write", e.code);
  }
}

/** Fails before the person is asked to approve when the token could not be kept afterwards. */
export function checkWritable(env = process.env) {
  ownerOnly(env);
  const probe = `${path(env)}.check-${randomBytes(6).toString("hex")}`;
  writePrivate(probe, "");
  rmSync(probe, { force: true });
}

export function saveLogin(token, origin, env = process.env) {
  ownerOnly(env);
  writePrivate(path(env), `${token}\n${origin}\n`);
}

/** True when a saved login was there. */
export function removeLogin(env = process.env) {
  try {
    unlinkSync(path(env));
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw unusable("remove", e.code);
  }
}

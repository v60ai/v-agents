// The apps this machine deployed, in one owner-only file (mode 0600, replaced by rename). It holds
// each app's token, which is a credential, and which folders deploy to a project of the account. Kept apart from the `v` CLI's deploys.json, whose lock
// Node cannot take.
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CliError } from "./errors.mjs";

const KEEP = 50;
const STALE_MS = 30_000;

export function configDir(env = process.env) {
  if (env.VOLO_CONFIG_DIR) return env.VOLO_CONFIG_DIR;
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "volo");
}

const failed = (what, why) =>
  new CliError(
    "other",
    "state_unusable",
    `cannot ${what} the saved apps file (${why})`,
    "set VOLO_CONFIG_DIR to a folder this user can write, or remove a damaged buildonv.json there",
  );

// Several folders may deploy to one project of the account, so those are kept apart by folder.
const same = (a, b) =>
  a.api === b.api && a.project_id === b.project_id && (!a.account || a.dir === b.dir);

export function store(dir = configDir()) {
  const path = join(dir, "buildonv.json");

  async function read() {
    let text;
    try {
      text = await readFile(path, "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw failed("read", e.code);
    }
    try {
      const apps = JSON.parse(text).apps;
      if (Array.isArray(apps)) return apps;
    } catch {}
    throw failed("read", "it is damaged");
  }

  async function locked(work) {
    const lock = `${path}.lock`;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      for (let i = 0; ; i++) {
        try {
          await (await open(lock, "wx", 0o600)).close();
          break;
        } catch (e) {
          if (e.code !== "EEXIST" || i > 400) throw e;
          const age = await stat(lock).then(
            (s) => Date.now() - s.mtimeMs,
            () => 0,
          );
          if (age > STALE_MS) await rm(lock, { force: true });
          else await sleep(100);
        }
      }
    } catch (e) {
      throw failed("lock", e.code);
    }
    try {
      return await work();
    } finally {
      await rm(lock, { force: true });
    }
  }

  async function write(apps) {
    const temp = `${path}.${randomBytes(6).toString("hex")}`;
    try {
      const handle = await open(temp, "wx", 0o600);
      try {
        await handle.writeFile(`${JSON.stringify({ version: 1, apps }, null, 2)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, path);
    } catch (e) {
      await rm(temp, { force: true });
      throw failed("write", e.code);
    }
  }

  return {
    path,
    /** Fails before a deploy when the token could not be kept afterwards. */
    check: () => locked(async () => write(await read())),
    /** Adds or replaces the app (same API and project); the newest is last. */
    save: (app) =>
      locked(async () => {
        const rest = (await read()).filter((a) => !same(a, app));
        await write([...rest, app].slice(-KEEP));
      }),
    /** Marks the app where it is: a claimed app must not become its folder's newest one. */
    markClaimed: (app) =>
      locked(async () =>
        write((await read()).map((a) => (same(a, app) ? { ...a, claimed: true } : a))),
      ),
    /** The newest app of folder `dir`, or the one with deployment `id`, on `api`. */
    async find({ api, dir: folder, id }) {
      const apps = (await read()).filter((a) => a.api === api);
      return apps.findLast((a) => (id ? a.deployment_id === id : a.dir === folder));
    },
  };
}

// Walks the folder and lists what will be sent and what is left out. The limits and name rules
// mirror the server's archive check, so a refusal comes before anything is uploaded.
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, parse } from "node:path";
import { CliError, clean } from "./errors.mjs";
import { BUILD_OUTPUT, gitignore, isCache } from "./gitignore.mjs";
import { contentSkip } from "./content.mjs";
import { defaultSkip, ignored, parseIgnore, pathSkip } from "./ignore.mjs";
import { checkRefs } from "./refs.mjs";
import { longNameCost } from "./tar.mjs";

export const LIMITS = { packed: 100 * 1048576, unpacked: 500 * 1048576, entries: 50_000 };
// Characters another tool may read as a slash, a backslash or a dot (archive/look_alike.rs).
const LOOK_ALIKES =
  /[\u{2044}\u{2215}\u{2571}\u{29f8}\u{ff0f}\u{2216}\u{2572}\u{29f5}\u{29f9}\u{fe68}\u{ff3c}\u{2024}\u{fe52}\u{ff0e}]/u;

const unsafe = (rel, what) =>
  new CliError(
    "input",
    "source_unsafe",
    `cannot send ${what}: ${clean(rel, 200)}`,
    "send only regular files and folders: remove the item or list it in .voloignore",
  );

function refusedName(name) {
  if (/\p{Cc}/u.test(name)) return "a name with a control character";
  if (name.includes("\\")) return "a name with a backslash";
  if (LOOK_ALIKES.test(name)) return "a name with a look-alike of a separator or dot";
  if (/%(2e|2f|5c|25|[01][0-9a-f]|7f)/i.test(name))
    return "a name with a percent-encoded character";
  if (name.includes("\u{fffd}")) return "a name that is not UTF-8";
  return null;
}

/** The real folder to pack; the home folder and a disk root are refused. */
export async function sourceRoot(dir) {
  let root;
  try {
    root = await realpath(dir);
    if (!(await lstat(root)).isDirectory()) throw new Error("not a folder");
  } catch {
    throw new CliError(
      "input",
      "no_such_folder",
      `not a folder: ${clean(dir, 200)}`,
      "pass the app folder",
    );
  }
  const home = await realpath(homedir()).catch(() => null);
  if (root === home || root === parse(root).root) {
    throw new CliError(
      "input",
      "source_unsafe",
      "this is your home folder or a disk root, so nothing was packed",
      "run the command inside the app folder, or pass that folder",
    );
  }
  return root;
}

async function voloignore(root) {
  try {
    return parseIgnore(await readFile(join(root, ".voloignore"), "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    if (e instanceof CliError) throw e;
    throw new CliError("other", "error", `cannot read .voloignore (${e.code})`);
  }
}

/**
 * `include`: exact relative paths that are sent although a default would leave them out.
 * `found.listed`: files that would be sent although .gitignore names them.
 * `skipped` is filled as the walk goes, so a caller has it also when the walk throws.
 */
export async function walk(root, include = [], limits = LIMITS, skipped = []) {
  const rules = await voloignore(root);
  const wanted = include.map((p) => p.replace(/^\.\//, "").replace(/\/+$/, ""));
  const git = await gitignore(root);
  const found = { entries: [], skipped, listed: [], bytes: 0, longNames: 0 };

  /** `closed`: inside a folder that --include only passes through, so only wanted paths count. */
  async function visit(parts, closed, under) {
    await git.load(parts);
    const names = await readdir(join(root, ...parts)).catch((e) => {
      throw new CliError(
        "other",
        "error",
        `cannot read a folder (${e.code}): ${clean(parts.join("/"), 200)}`,
      );
    });
    for (const name of names.sort()) {
      const here = [...parts, name];
      const rel = here.join("/");
      const meta = await lstat(join(root, ...here)).catch(() => {
        throw unsafe(rel, "a file that cannot be read (or whose name is not UTF-8)");
      });
      const isDir = meta.isDirectory();
      // A linked node_modules is left out like a real one; other links are refused below.
      const linked = name === "node_modules" && meta.isSymbolicLink();
      const skip =
        defaultSkip(name, isDir || linked) ??
        pathSkip(rel) ??
        (meta.isFile() ? await contentSkip(name, join(root, ...here)) : null);
      const inGit = under || git.ignored(here, isDir);
      const named = wanted.includes(rel);
      // Inside a folder that --include names, the folders above say nothing.
      const above = wanted.some((w) => rel.startsWith(`${w}/`)) ? [] : parts;
      const cache =
        inGit && isCache(name, isDir, above)
          ? "a cache or generated file named by .gitignore"
          : null;
      const why = ignored(rules, here, isDir) ? "in .voloignore" : (skip ?? cache);
      const onTheWay = isDir && wanted.some((w) => w.startsWith(`${rel}/`));
      // .voloignore and .git always win over --include.
      const forced = why !== "in .voloignore" && why !== "version control" && (named || onTheWay);
      if (closed && !named && !onTheWay) continue;
      if (why && !forced) {
        found.skipped.push({ path: isDir ? `${rel}/` : rel, why });
        continue;
      }
      const bad = refusedName(name);
      if (bad) throw unsafe(rel, bad);
      const written = isDir ? `${rel}/` : rel;
      if (Buffer.byteLength(written) > 1024 || Buffer.byteLength(name) > 255 || here.length > 64) {
        throw new CliError(
          "input",
          "source_path_too_long",
          `path too long or too deep: ${clean(rel, 200)}`,
          "shorten or flatten the path, or list it in .voloignore",
        );
      }
      if (!isDir && !meta.isFile()) {
        throw unsafe(rel, meta.isSymbolicLink() ? "a symbolic link" : "a special file");
      }
      found.longNames += longNameCost(written);
      found.entries.push({ rel: written, isDir, size: isDir ? 0 : meta.size, mode: meta.mode });
      found.bytes += isDir ? 0 : meta.size;
      check(found, limits);
      const listed = inGit && !wanted.some((w) => rel === w || rel.startsWith(`${w}/`));
      if (listed && !isDir) found.listed.push(rel);
      // Build output is meant to be sent; rules that name single files in it still count.
      const passes = listed && !(isDir && !under && BUILD_OUTPUT.includes(name));
      if (isDir) await visit(here, !named && (closed || Boolean(why)), passes);
    }
  }

  await visit([], false, false);
  const missing = wanted.find((w) => !found.entries.some((e) => e.rel.replace(/\/$/, "") === w));
  if (missing !== undefined) {
    throw new CliError(
      "input",
      "include_not_found",
      `--include names nothing that can be sent: ${clean(missing, 200)}`,
      "give the path as it is inside the folder; .voloignore and .git cannot be included",
    );
  }
  await checkRefs(root, skipped);
  return found;
}

function check(found, limits) {
  const refuse = (code, message) =>
    new CliError(
      "input",
      code,
      message,
      "leave out dependencies, build output and large files (list them in .voloignore)",
    );
  if (found.entries.length > limits.entries) {
    throw refuse("source_too_many_files", `more than ${limits.entries} files and folders`);
  }
  if (found.bytes > limits.unpacked) {
    const mb = Math.floor(limits.unpacked / 1048576);
    throw refuse("source_too_large", `the files add up to more than ${mb} MB`);
  }
  if (found.longNames > 1048576) {
    throw refuse("source_unsafe", "too many long file paths for the server to accept");
  }
}

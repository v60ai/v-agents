// What git would ignore. Such files are often private (keys, local settings), and a static site
// publishes every file it gets, so walk.mjs does not send one unless --include names it. Covers
// .gitignore files from the repository's top down; not .git/info/exclude or the global file.
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

// Named by .gitignore and safe to leave out without asking: caches, and what tools and editors
// make again by themselves. Everything else that .gitignore names is still refused.
const CACHE_DIRS = [".next", "target", "__pycache__", ".venv", "venv", "coverage", ".cache"];
// Also covers single files under them, for rules such as `.vscode/*` with a `!` exception.
const TOOL_DIRS = [
  ".vercel",
  ".netlify",
  ".turbo",
  ".svelte-kit",
  ".nuxt",
  ".output",
  ".astro",
  ".angular",
  ".expo",
  ".parcel-cache",
  ".nyc_output",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  ".gradle",
  ".idea",
  ".vscode",
];
const GENERATED_FILES = /^next-env\.d\.ts$|^thumbs\.db$|\.(pyc|log|tsbuildinfo|swp)$/i;
/** Build output is ignored by git and is what a static site serves: sent as usual. */
export const BUILD_OUTPUT = ["dist", "build", "out", "public"];

/** `parents`: the folder names above the entry. */
export const isCache = (name, isDir, parents = []) =>
  parents.some((p) => TOOL_DIRS.includes(p)) ||
  (isDir ? CACHE_DIRS.includes(name) || TOOL_DIRS.includes(name) : GENERATED_FILES.test(name));

const escape = (c) => c.replace(/[$()*+.?[\\\]^{|}]/, "\\$&");

function toRegex(pattern) {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    const close = c === "[" ? pattern.indexOf("]", i + 2) : -1;
    if (c === "\\" && i + 1 < pattern.length) {
      out += escape(pattern[++i]);
    } else if (c === "*" && pattern[i + 1] === "*") {
      const folders = pattern[i + 2] === "/";
      out += folders ? "(?:.*/)?" : ".*";
      i += folders ? 2 : 1;
    } else if (c === "*") {
      out += "[^/]*";
    } else if (c === "?") {
      out += "[^/]";
    } else if (close > 0) {
      out += `[${pattern.slice(i + 1, close).replace(/^!/, "^")}]`;
      i = close;
    } else {
      out += escape(c);
    }
  }
  return out;
}

function parseRules(text, folder) {
  const base = folder.length;
  const rules = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trimEnd();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    if (negated) line = line.slice(1);
    const dirsOnly = line.endsWith("/");
    line = line.replace(/\/+$/, "");
    const anchored = line.includes("/");
    line = line.replace(/^\/+/, "");
    if (!line) continue;
    try {
      const re = new RegExp(`^${anchored ? "" : "(?:.*/)?"}${toRegex(line)}$`);
      rules.push({ folder, base, re, negated, dirsOnly });
    } catch {
      // A pattern that is not one we can read names nothing.
    }
  }
  return rules;
}

async function repositoryTop(root) {
  const home = homedir();
  for (let dir = root; dir !== home && dir !== dirname(dir); dir = dirname(dir)) {
    if (await lstat(join(dir, ".git")).catch(() => null)) return dir;
  }
  return root;
}

/** `load(parts)` reads one folder's .gitignore; `ignored(parts, isDir)` asks about an entry. */
export async function gitignore(root) {
  const top = await repositoryTop(root);
  const above = relative(top, root).split(sep).filter(Boolean);
  const rules = [];
  async function read(parts) {
    const text = await readFile(join(top, ...parts, ".gitignore"), "utf8").catch(() => "");
    rules.push(...parseRules(text, parts));
  }
  for (let i = 0; i < above.length; i++) await read(above.slice(0, i));
  return {
    load: (parts) => read([...above, ...parts]),
    ignored(parts, isDir) {
      const full = [...above, ...parts];
      let ignored = false;
      for (const r of rules) {
        if (r.dirsOnly && !isDir) continue;
        // A rule reaches only below the folder that holds it.
        if (r.base >= full.length || !r.folder.every((name, i) => name === full[i])) continue;
        if (!r.re.test(full.slice(r.base).join("/"))) continue;
        ignored = !r.negated;
      }
      return ignored;
    },
  };
}

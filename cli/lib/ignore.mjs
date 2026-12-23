// What is left out of the upload: V's safe defaults (dependencies, secrets, version control) and
// `.voloignore`, with the same rules and default names as the `v` CLI (backend/bins/cli/src,
// ignore.rs and ignore_defaults.rs): change them together.
import { CliError } from "./errors.mjs";

// Matched against one name, in lower case. `--include <path>` sends one of these anyway.
const DEFAULT_DIRS = [
  "node_modules",
  ".git",
  ".volo",
  ".ssh",
  ".aws",
  ".gnupg",
  ".docker",
  ".kube",
  ".azure",
  ".gcloud",
  ".terraform",
  ".codex",
  ".env",
  ".env.*",
];
// `env.*` and `secrets.*` only with data endings: env.ts and secrets.py are source code.
// Certificates, .npmrc and .yarnrc.yml are judged by content (content.mjs).
const DEFAULT_FILES = [
  ".env*",
  "*.env",
  "env.local",
  "env.dev",
  "env.development",
  "env.test",
  "env.staging",
  "env.prod",
  "env.production",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "secrets.toml",
  "secrets.txt",
  "credentials*.json",
  "*service*account*.json",
  "*.tfvars",
  "*.tfvars.json",
  "*.p8",
  "*.ppk",
  ".dockercfg",
  ".vault-token",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.jks",
  "*.keystore",
  "*.tfstate",
  "*.tfstate.*",
  "id_rsa*",
  "id_dsa*",
  "id_ecdsa*",
  "id_ed25519*",
  ".netrc",
  ".pypirc",
  ".git-credentials",
  ".htpasswd",
  ".ds_store",
  // `*.db` is not here: many apps ship data files under that name.
  ".dev.vars",
  ".pgpass",
  "*firebase-adminsdk*.json",
  ".mcp.json",
  "kubeconfig",
  "kubeconfig.yaml",
  "kubeconfig.yml",
  "*.kubeconfig",
  "*.sqlite-wal",
  "*.sqlite-shm",
  "*.sqlite3-wal",
  "*.sqlite3-shm",
];
// Example files that name the settings without holding them.
const TEMPLATES = ["*.env*.example", "*.env*.sample", "*.env*.template", "*.env.dist"];
// Secrets only in these places; the same names elsewhere are ordinary files.
const PATHS = [".cursor/mcp.json", ".claude/settings.local.json"];
// app.env.production holds settings; app.env.ts is source.
const SOURCE = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs", "java", "php"];
// A backup of a key is still the key: server.key.old, key.pem.bak.
const KEY_BACKUP = /\.(key|pem|p12|pfx)(\.(old|bak|orig|backup|save)|~)$/;

/** Why a file is left out because of where it is (`rel` is the path inside the folder). */
export function pathSkip(rel) {
  const low = rel.toLowerCase();
  return PATHS.some((p) => low === p || low.endsWith(`/${p}`)) ? "may hold a secret" : null;
}

/** `*` and `?` over one name; one backtrack point, so never exponential. */
export function matches(pattern, name) {
  const p = Array.from(pattern);
  const t = Array.from(name);
  let pi = 0;
  let ti = 0;
  let star = null;
  while (ti < t.length) {
    if (p[pi] === "*") {
      star = [pi++, ti];
    } else if (pi < p.length && (p[pi] === "?" || p[pi] === t[ti])) {
      pi++;
      ti++;
    } else if (star) {
      pi = star[0] + 1;
      ti = ++star[1];
    } else {
      return false;
    }
  }
  return p.slice(pi).every((c) => c === "*");
}

/** Why a name is left out by default, or null. */
export function defaultSkip(name, isDir) {
  const low = name.toLowerCase();
  if (low === ".git") return "version control";
  if (isDir) return DEFAULT_DIRS.some((p) => matches(p, low)) ? "left out by default" : null;
  if (TEMPLATES.some((p) => matches(p, low))) return null;
  const env = matches("*.env.*", low) && !SOURCE.includes(low.split(".").at(-1));
  const secret = env || KEY_BACKUP.test(low) || DEFAULT_FILES.some((p) => matches(p, low));
  return secret ? "may hold a secret" : null;
}

export function parseIgnore(text) {
  const rules = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const why = line.startsWith("!") ? "`!` (negation)" : line.includes("**") ? "`**`" : null;
    if (why) {
      throw new CliError(
        "input",
        "voloignore_unsupported",
        `.voloignore line ${i + 1} uses ${why}, which is not supported`,
        "list the exact names or simple `*` patterns instead (no `!` and no `**`), then run again",
      );
    }
    const body = line.replace(/\/+$/, "");
    const segments = body.split("/").filter(Boolean);
    if (segments.length === 0) return;
    rules.push({
      segments,
      anchored: body.startsWith("/") || body.includes("/"),
      dirsOnly: line.endsWith("/"),
    });
  });
  return rules;
}

/** `parts` is the root-relative path split into names. */
export function ignored(rules, parts, isDir) {
  return rules.some((r) => {
    if (r.dirsOnly && !isDir) return false;
    if (!r.anchored) return matches(r.segments[0], parts.at(-1));
    return r.segments.length === parts.length && r.segments.every((s, i) => matches(s, parts[i]));
  });
}

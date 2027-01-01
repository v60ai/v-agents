// A build that names a file which is not uploaded fails on the server: say so before the upload.
// Reads the root Dockerfile (COPY, ADD) and Compose file (env_file) by line, and matches exact
// paths only. The same rules as the `v` CLI (pack_refs.rs).
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CliError } from "./errors.mjs";

// The server's order: it reads the first one only.
const COMPOSE = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"];
const STATIC_ROOTS = ["", "dist/", "build/", "public/", "out/"].map((dir) => `${dir}index.html`);

/** The sources of every COPY and ADD that takes files from the folder. */
function copied(dockerfile) {
  return dockerfile
    .replace(/\\\r?\n/g, " ")
    .split("\n")
    .flatMap((line) => {
      const [first, ...words] = line.trim().split(/\s+/);
      if (!/^(copy|add)$/i.test(first) || words.some((w) => w.startsWith("--from="))) return [];
      const paths = words
        .filter((w) => !w.startsWith("--"))
        .map((w) => w.replace(/^[[\]",]+|[[\]",]+$/g, ""))
        .filter(Boolean);
      return paths.slice(0, -1);
    });
}

/** The paths of every env_file, but those marked `required: false`. */
function envFiles(compose) {
  const clean = (v) => v.trim().replace(/^["']+|["']+$/g, "");
  const lines = compose.split(/\r?\n/).map((l) => l.trim());
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("env_file:")) continue;
    const rest = lines[i].slice("env_file:".length).split(" #")[0].trim();
    if (rest) {
      out.push(
        ...rest
          .replace(/^\[|\]$/g, "")
          .split(",")
          .map(clean),
      );
      continue;
    }
    for (let next = lines[i + 1]; next !== undefined; next = lines[++i + 1]) {
      if (next.startsWith("- ")) {
        out.push(
          clean(
            next
              .slice(2)
              .split(" #")[0]
              .trim()
              .replace(/^path:/, ""),
          ),
        );
      } else if (next.replaceAll(" ", "") === "required:false") out.pop();
      else if (next.startsWith("path:")) out.push(clean(next.slice(5)));
      else if (next && !next.startsWith("#") && !next.includes("required:")) break;
    }
  }
  return out;
}

/** Every service has `image:` and none has `build:`. */
function imageOnly(compose) {
  const lines = compose
    .split("\n")
    .map((l) => [l.length - l.trimStart().length, l.trim()])
    .filter(([, l]) => l && !l.startsWith("#"));
  const top = lines.findIndex(([indent, l]) => indent === 0 && l.startsWith("services:"));
  if (top < 0) return false;
  let level = 0;
  let inside = 0;
  const found = [];
  for (const [indent, line] of lines.slice(top + 1)) {
    if (indent === 0) break;
    if (level === 0 || indent === level) {
      level = indent;
      inside = 0;
      found.push({ image: line.includes("image:"), build: line.includes("build:") });
    } else if (found.length) {
      inside ||= indent;
      if (indent !== inside) continue;
      found.at(-1).image ||= line.startsWith("image:");
      found.at(-1).build ||= line.startsWith("build:");
    }
  }
  return found.length > 0 && found.every((s) => s.image && !s.build);
}

// The Compose file the server would read, if any: none beside a root Dockerfile or volo.toml
// services, and an image-only one gives way to a static site.
async function composeUsed(sent, read) {
  if (sent("Dockerfile")) return null;
  const toml = sent("volo.toml") ? await read("volo.toml") : "";
  if (/^\s*(\[\s*services\s*[\].]|services\s*[=.])/m.test(toml)) return null;
  const file = COMPOSE.find(sent);
  if (!file) return null;
  return STATIC_ROOTS.some(sent) && imageOnly(await read(file)) ? null : file;
}

// For a secret, keeping it out of the upload comes first.
function fix(by, path, why) {
  const include = `add \`--include ${path}\` to the command`;
  if (why !== "may hold a secret" && why !== "holds a key or a token") {
    return `if it may be uploaded, ${include}`;
  }
  const line =
    by === "Dockerfile" ? "take it out of the COPY or ADD line" : "remove the env_file line";
  return `set its values as Variables on the project's page (or PUT /v1/projects/ID/env/NAME; a no-account deploy cannot set variables) and ${line}; only if it holds no secret, ${include}`;
}

/** Throws when the build names a path in `skipped`. What .voloignore lists is not checked. */
export async function checkRefs(root, skipped) {
  const read = (name) => readFile(join(root, name), "utf8").catch(() => "");
  const named = copied(await read("Dockerfile")).map((path) => ["Dockerfile", path]);
  const left = new Set(skipped.map((s) => s.path));
  const sent = (name) => existsSync(join(root, name)) && !left.has(name);
  const file = await composeUsed(sent, read);
  if (file) named.push(...envFiles(await read(file)).map((path) => [file, path]));
  for (const [by, raw] of named) {
    const path = raw.replace(/^(\.\/)+/, "").replace(/^\/+|\/+$/g, "");
    const gone = skipped.find((s) => {
      const left = s.path.replace(/\/$/, "");
      return s.why !== "in .voloignore" && (path === left || path.startsWith(`${left}/`));
    });
    if (!gone) continue;
    throw new CliError(
      "input",
      "left_out_but_needed",
      `${by} names ${path}, which would not be uploaded (${gone.why}); nothing was sent`,
      fix(by, path, gone.why),
    );
  }
}

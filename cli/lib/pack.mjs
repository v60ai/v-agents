// Packs a folder into a temporary .tar.gz (owner-only, removed by `cleanup`).
import { createWriteStream, rmSync } from "node:fs";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliError, clean } from "./errors.mjs";
import { writeTarGz } from "./tar.mjs";
import { LIMITS, sourceRoot, walk } from "./walk.mjs";

// The root files the server can build or serve (backend/bins/cli/src/pack_roots.rs).
const BUILDABLE = [
  "Dockerfile",
  "volo.toml",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "package.json",
  "deno.json",
  "deno.jsonc",
  "requirements.txt",
  "pyproject.toml",
  "Pipfile",
  "go.mod",
  "Gemfile",
  "composer.json",
  "Cargo.toml",
  "mix.exs",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "gleam.toml",
  "index.html",
  "dist/index.html",
  "build/index.html",
  "public/index.html",
  "out/index.html",
];

const temps = new Set();

/** Removes every temporary archive; also run when the process is interrupted. */
export function cleanup() {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
  temps.clear();
}

function tooLarge(size, max) {
  return new CliError(
    "input",
    "source_too_large",
    `the archive is ${Math.ceil(size / 1048576)} MB, over the ${Math.floor(max / 1048576)} MB limit`,
    "leave out build output and large files (list them in .voloignore)",
  );
}

export async function pack(dir, include = [], limits = LIMITS, skippedOut = []) {
  const root = await sourceRoot(dir);
  const found = await walk(root, include, limits, skippedOut);
  if (!found.entries.some((e) => !e.isDir && BUILDABLE.includes(e.rel))) {
    throw new CliError(
      "input",
      "dockerfile_missing",
      "there is no Dockerfile, Compose file, volo.toml, project file or index.html to send",
      "for a static site put index.html in the folder (or in dist, build, public or out); otherwise write a Dockerfile that EXPOSEs one port (for example 8080) and listens on it; V does not set PORT, so add ENV PORT=8080 if the app reads it",
    );
  }
  const temp = await mkdtemp(join(tmpdir(), "buildonv-"));
  temps.add(temp);
  const archive = join(temp, "app.tar.gz");
  const entries = found.entries.map((e) => ({ ...e, file: join(root, ...e.rel.split("/")) }));
  await writeTarGz(entries, createWriteStream(archive, { mode: 0o600 }));
  const size = (await stat(archive)).size;
  if (size > limits.packed) throw tooLarge(size, limits.packed);
  const { skipped, listed } = found;
  return { root, archive, size, entries: found.entries, skipped, listed };
}

/** Before an upload: a file git ignores is often private, and a static site would publish it. */
export function refuseListed({ listed }) {
  if (listed.length === 0) return;
  const shown = listed.slice(0, 15).map((path) => clean(path, 120));
  const more = listed.length > 15 ? ` and ${listed.length - 15} more` : "";
  throw new CliError(
    "input",
    "gitignored_file",
    `nothing was sent: .gitignore names ${shown.join(", ")}${more}`,
    "leave them out by listing them in .voloignore, or, if they are meant to be uploaded, send each file or folder with --include <path>",
  );
}

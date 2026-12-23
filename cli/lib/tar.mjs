// A small tar writer: ustar headers, and a GNU long-name entry for a path that does not fit.
// Entries have no time or owner, so the same files give the same tar. Also used by
// frontend/apps/web/scripts/cli-pack.mjs to build this package's own tarball.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { CliError, clean } from "./errors.mjs";

const BLOCK = 512;
const pad = (n) => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK);

/** ustar splits a path into a prefix (155 bytes) and a name (100 bytes) at a `/`. */
function split(path) {
  const bytes = Buffer.from(path);
  if (bytes.length <= 100) return [Buffer.alloc(0), bytes];
  for (let i = bytes.length - 2; i > 0; i--) {
    if (bytes[i] !== 0x2f) continue;
    if (i <= 155 && bytes.length - i - 1 <= 100)
      return [bytes.subarray(0, i), bytes.subarray(i + 1)];
  }
  return null;
}

/** Bytes a long path costs in the server's 1 MiB budget for name headers; 0 for a normal one. */
export const longNameCost = (path) => (split(path) ? 0 : Buffer.byteLength(path) + 1 + BLOCK);

function header(name, prefix, size, mode, type) {
  const h = Buffer.alloc(BLOCK);
  const octal = (value, at, len) => h.write(value.toString(8).padStart(len - 1, "0"), at, len - 1);
  name.copy(h, 0, 0, 100);
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(0, 136, 12);
  h.write(type, 156, 1);
  h.write("ustar\x0000", 257, 8);
  prefix.copy(h, 345, 0, 155);
  // The checksum counts its own field as spaces.
  h.fill(" ", 148, 156);
  const sum = h.reduce((a, b) => a + b, 0);
  h.write(`${sum.toString(8).padStart(6, "0")}\x00 `, 148, 8);
  return h;
}

function headers(path, size, mode, type) {
  const fits = split(path);
  if (fits) return [header(fits[1], fits[0], size, mode, type)];
  const long = Buffer.from(`${path}\x00`);
  const none = Buffer.alloc(0);
  const link = header(Buffer.from("././@LongLink"), none, long.length, 0o644, "L");
  const short = Buffer.from(path).subarray(0, 100);
  return [link, long, pad(long.length), header(short, none, size, mode, type)];
}

/** Exactly `size` bytes of the file, never following a link swapped in after the walk. */
async function* contents(file, size, rel) {
  const changed = () =>
    new CliError(
      "input",
      "source_changed",
      `a file changed while it was being packed: ${clean(rel, 200)}`,
      "stop whatever is writing to the folder (a dev server, a build) and run the command again",
    );
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(file, flags).catch(() => {
    throw changed();
  });
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== size) throw changed();
    let left = size;
    while (left > 0) {
      const buf = Buffer.alloc(Math.min(left, 65536));
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) throw changed();
      left -= bytesRead;
      yield buf.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}

/**
 * Writes `entries` as a gzipped tar into `out` (a writable stream). Each entry is
 * `{rel, isDir, size, mode, file}`; a folder's `rel` ends with `/`.
 */
export async function writeTarGz(entries, out) {
  async function* blocks() {
    for (const e of entries) {
      // Windows keeps no execute bit: everything is executable there, as Docker does.
      const exec = e.isDir || e.mode & 0o111 || process.platform === "win32";
      const mode = exec ? 0o755 : 0o644;
      yield* headers(e.rel, e.isDir ? 0 : e.size, mode, e.isDir ? "5" : "0");
      if (e.isDir) continue;
      yield* contents(e.file, e.size, e.rel);
      yield pad(e.size);
    }
    yield Buffer.alloc(BLOCK * 2);
  }
  // Empty chunks (the padding of a 512-byte file) are dropped: they would add nothing.
  async function* full() {
    for await (const chunk of blocks()) if (chunk.length > 0) yield chunk;
  }
  await pipeline(Readable.from(full(), { objectMode: false }), createGzip(), out);
}

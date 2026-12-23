// The proof of work of a deploy with no email: find n so that SHA-256("<challenge>:<n>") starts
// with `difficulty` zero bits (backend/bins/cli/src/http/pow.rs).
import * as crypto from "node:crypto";
import { setImmediate as breathe } from "node:timers/promises";

/** More than this and we refuse: a server must not make this machine spin without end. */
export const MAX_DIFFICULTY = 26;

// `crypto.hash` (Node 21.7+) is faster; Node 20 uses createHash.
const sha256 = crypto.hash
  ? (text) => crypto.hash("sha256", text, "buffer")
  : (text) => crypto.createHash("sha256").update(text).digest();

export function zeroBits(hash) {
  let bits = 0;
  for (const byte of hash) {
    if (byte !== 0) return bits + Math.clz32(byte) - 24;
    bits += 8;
  }
  return bits;
}

/** Yields between batches so Ctrl-C and a kill signal are still handled. */
export async function solve(challenge, difficulty) {
  for (let n = 0; ;) {
    for (const end = n + 50_000; n < end; n++) {
      if (zeroBits(sha256(`${challenge}:${n}`)) >= difficulty) return String(n);
    }
    await breathe();
  }
}

// What only the content tells: a certificate file that carries a private key, a registry file
// that carries a token. The same rules as the `v` CLI (pack_content.rs). Nothing read is printed.
import { readFile, stat } from "node:fs/promises";

// A larger file is not read, and is left out.
const MOST = 4 * 1024 * 1024;

// A value written out, not ${NAME} filled in from the environment.
const written = (value) => {
  const v = value.trim().replace(/^["']+|["']+$/g, "");
  return v !== "" && !v.startsWith("${");
};

// https://user:password@registry
const urlPassword = (value) => /:\/\/[^/@$]*:[^/@$]*@/.test(value);

function npmSecret(text) {
  return text.split("\n").some((raw) => {
    const line = raw.trim();
    const at = line.indexOf("=");
    if (line.startsWith("#") || line.startsWith(";") || at < 0) return false;
    const key = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1);
    return (/(_authtoken|_auth|_password)$/.test(key) && written(value)) || urlPassword(value);
  });
}

function yarnSecret(text) {
  return text.split("\n").some((raw) => {
    const line = raw.trim();
    const at = line.indexOf(":");
    if (line.startsWith("#") || at < 0) return false;
    const key = line.slice(0, at).toLowerCase();
    return /npmauthtoken|npmauthident/.test(key) && written(line.slice(at + 1));
  });
}

// One DER element: its tag, its content and what follows it.
function element(bytes) {
  if (!bytes || bytes.length < 2) return null;
  let length = bytes[1];
  let at = 2;
  if (length >= 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 3 || bytes.length < at + count) return null;
    length = bytes.readUIntBE(at, count);
    at += count;
  }
  if (bytes.length < at + length) return null;
  return {
    tag: bytes[0],
    body: bytes.subarray(at, at + length),
    rest: bytes.subarray(at + length),
  };
}

// Exactly one X.509 v3 certificate: a signed part that opens with the version, the algorithm, the
// signature, and nothing else. Every private key format differs at one of these.
function x509(bytes) {
  const whole = element(bytes);
  if (whole?.tag !== 0x30 || whole.rest.length) return false;
  const signed = element(whole.body);
  const algorithm = element(signed?.rest);
  const signature = element(algorithm?.rest);
  return (
    signed?.tag === 0x30 &&
    algorithm?.tag === 0x30 &&
    signature?.tag === 0x03 &&
    signature.rest.length === 0 &&
    signed.body.subarray(0, 4).equals(Buffer.from([0xa0, 0x03, 0x02, 0x01]))
  );
}

/** Why a regular file is left out because of what it holds, or null. */
export async function contentSkip(name, path) {
  const low = name.toLowerCase();
  let holds;
  if (/\.(pem|crt|cer|der)$/.test(low)) holds = (text) => text.includes("PRIVATE KEY");
  else if (low === ".npmrc") holds = npmSecret;
  else if (low === ".yarnrc.yml") holds = yarnSecret;
  else return null;
  // A .der key holds no text to look for, so only a certificate is sent.
  const unnamedDer = low.endsWith(".der") && !/\.(crt|cer)\.der$/.test(low);
  let secret = true;
  try {
    if ((await stat(path)).size <= MOST) {
      const bytes = await readFile(path);
      secret = holds(bytes.toString("utf8")) || (unnamedDer && !x509(bytes));
    }
  } catch {
    // Unreadable: left out.
  }
  return secret ? "holds a key or a token" : null;
}

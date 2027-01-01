// One request on node:http/https: no redirects (a token never follows one), a bounded answer, and
// a network error that says whether the request may have reached the server.
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { CliError } from "./errors.mjs";

const MAX_REPLY = 1048576;

/** A multipart form: text fields first (the server reads them before the file), then the archive. */
export function form(fields, archive, size) {
  const boundary = `buildonv${randomBytes(16).toString("hex")}`;
  const part = (rest) => `--${boundary}\r\nContent-Disposition: form-data; ${rest}`;
  let head = "";
  for (const [name, value] of fields) {
    // A value from the command line must not break out of its part.
    head += part(`name="${name}"\r\n\r\n${String(value).replace(/[\r\n]+/g, " ")}\r\n`);
  }
  head += part('name="source"; filename="app.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n');
  const tail = `\r\n--${boundary}--\r\n`;
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    length: Buffer.byteLength(head) + size + Buffer.byteLength(tail),
    head,
    tail,
    archive,
  };
}

/** A JSON body for `send`. */
export function json(doc) {
  const head = JSON.stringify(doc);
  return { type: "application/json", length: Buffer.byteLength(head), head };
}

function networkError(sent, why) {
  const err = new CliError(
    "network",
    "network",
    `could not reach the server (${why})`,
    "check the network and the API address, then retry",
  );
  err.sent = sent;
  return err;
}

/**
 * One fresh GET of the app's own address: `{status}` once the headers are in (for https that
 * means the certificate verified), else `{error}`. The body is not read.
 */
export function probe(url, timeout = 10_000) {
  const secure = url.startsWith("https:");
  return new Promise((resolve) => {
    const make = secure ? httpsRequest : httpRequest;
    const req = make(url, { agent: false, rejectUnauthorized: true }, (res) => {
      clearTimeout(deadline);
      resolve({ status: res.statusCode });
      req.destroy();
    });
    const deadline = setTimeout(() => req.destroy(new Error("timed out")), timeout);
    req.on("error", (e) => {
      clearTimeout(deadline);
      resolve({ error: e.code ?? e.message });
    });
    req.end();
  });
}

/** Resolves `{status, retryAfter, body}`; `body` is the parsed JSON or null. */
export function send(url, { method = "GET", headers = {}, body, timeout = 30_000 } = {}) {
  const target = new URL(url);
  const secure = target.protocol === "https:";
  const make = secure ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    let connected = false;
    let answered = false;
    let file;
    let deadline;
    const done = () => {
      clearTimeout(deadline);
      file?.destroy();
    };
    const fail = (why) => {
      done();
      reject(networkError(connected, why));
    };
    const all = { ...headers };
    if (body) Object.assign(all, { "content-type": body.type, "content-length": body.length });
    // rejectUnauthorized is explicit, so NODE_TLS_REJECT_UNAUTHORIZED cannot switch it off.
    const req = make(target, { method, headers: all, rejectUnauthorized: true }, (res) => {
      answered = true;
      // A refusal can come before the upload is over: stop sending and read it.
      if (file && res.statusCode !== 202) {
        file.unpipe(req);
        file.destroy();
      }
      const chunks = [];
      let size = 0;
      res.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_REPLY) req.destroy(new Error("answer too large"));
        else chunks.push(chunk);
      });
      res.on("aborted", () => fail("the answer was cut off"));
      res.on("end", () => {
        done();
        if (body && !req.writableEnded) req.destroy();
        let parsed = null;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {}
        const after = Number(res.headers["retry-after"]);
        resolve({
          status: res.statusCode,
          retryAfter: Number.isInteger(after) && after >= 0 ? after : undefined,
          body: parsed,
        });
      });
    });
    deadline = setTimeout(() => req.destroy(new Error("timed out")), timeout);
    req.on("socket", (socket) => {
      const up = () => (connected = true);
      // A reused connection is already up.
      if (!socket.connecting) up();
      else socket.once(secure ? "secureConnect" : "connect", up);
    });
    // The system's error text can carry addresses, so only its code is shown when there is one.
    // After the answer began, a broken upload pipe says nothing new: the answer decides.
    req.on("error", (e) => {
      if (!answered) fail(e.code ?? e.message);
    });
    if (!body?.archive) {
      req.end(body?.head);
      return;
    }
    req.write(body.head);
    file = createReadStream(body.archive);
    file.on("error", (e) => req.destroy(e));
    file.on("end", () => req.end(body.tail));
    file.pipe(req, { end: false });
  });
}

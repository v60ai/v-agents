// One error type, with the exit codes of the `v` CLI (backend/bins/cli/src/error.rs). Never renumber.
export const EXIT = {
  other: 1,
  usage: 2,
  input: 3,
  not_found: 4,
  unavailable: 5,
  network: 6,
  conflict: 7,
  rate_limited: 8,
  deploy_failed: 9,
  wait_timeout: 10,
  auth: 11,
  payment: 12,
};

export class CliError extends Error {
  /** `message` never holds a token; `fix` tells an agent what to do next. */
  constructor(kind, code, message, fix, extra = {}) {
    super(message);
    this.kind = kind;
    this.code = code;
    this.fix = fix;
    this.exit = EXIT[kind] ?? 1;
    this.retryAfter = extra.retryAfter;
    // V's report of a failed deployment: the object, and its plain text for a terminal.
    this.failure = extra.failure;
    this.report = extra.report;
    this.also = extra.also ?? [];
    this.missing = extra.missing;
  }
}

// Control, bidirectional and invisible characters, which make text read differently from what it is:
// the list of `volo_kernel::hidden` (backend/shared/kernel/src/text.rs).
const HIDDEN =
  /[\p{Cc}\u{AD}\u{34F}\u{61C}\u{180E}\u{3164}\u{200B}-\u{200F}\u{2028}-\u{202E}\u{2060}-\u{206F}\u{FEFF}\u{FFA0}\u{E0000}-\u{E007F}]/u;

/** Text from a server or a disk is shown to a person, so hidden characters go. */
export function clean(text, max = 500) {
  return Array.from(String(text))
    .filter((c) => c === "\n" || c === "\t" || !HIDDEN.test(c))
    .slice(0, max)
    .join("");
}

function kindOf(status) {
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "payment";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if ([400, 413, 415, 422].includes(status)) return "input";
  return status >= 500 ? "unavailable" : "other";
}

/** A refused file's other problems: `{code, message, fix}` each, the first 20. */
function others(list, text) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 20)
    .map((o) => ({ code: text(o?.code), message: text(o?.message), fix: text(o?.fix) }))
    .filter((o) => o.message);
}

/** What the project lacks, as calls to make (`{needs, method, path, ...}`): for `--json` only. */
function lacking(list) {
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const text = JSON.stringify(list.slice(0, 10));
  return text.length <= 4000 ? JSON.parse(clean(text, 4000)) : undefined;
}

/** The server's `{error: {code, message, fix}}`, with its `Retry-After`. */
export function fromReply(reply) {
  const err = reply.body?.error ?? {};
  const text = (v) => (typeof v === "string" && v ? clean(v) : undefined);
  const retryAfter = reply.retryAfter;
  let fix = text(err.fix);
  if (retryAfter !== undefined) {
    fix = [fix, `Retry after ${retryAfter} seconds.`].filter(Boolean).join(" ");
  }
  return new CliError(
    kindOf(reply.status),
    text(err.code) ?? kindOf(reply.status),
    text(err.message) ?? `the server answered HTTP ${reply.status}`,
    fix,
    { retryAfter, also: others(err.also, text), missing: lacking(err.missing) },
  );
}

export const unexpected = () =>
  new CliError("other", "unexpected_answer", "the server's answer was not what was expected");

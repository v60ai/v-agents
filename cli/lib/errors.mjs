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
  }
}

// Control characters and the bidi overrides that make text read differently from what it is.
const HIDDEN = /[\p{Cc}\p{Bidi_Control}]/u;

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
    { retryAfter },
  );
}

export const unexpected = () =>
  new CliError("other", "unexpected_answer", "the server's answer was not what was expected");

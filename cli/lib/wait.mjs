// Waits for a deployment to be live. "Live" is said only when the server reports it AND the app's
// address answers over verified HTTPS: a new certificate can take a minute after the first.
import { setTimeout as sleep } from "node:timers/promises";
import { RUN } from "./agent.mjs";
import { CliError, clean } from "./errors.mjs";
import { probe } from "./http.mjs";

const POLL_MS = 3000;
const HTTPS_GRACE_MS = 120_000;
const DEAD = ["failed", "stopped", "removed"];
// The gateway's answers while it cannot reach the app yet.
const NOT_YET = [502, 503, 504];

/** `{https_verified, http_status, why}`. Plain http counts only for a local test API. */
export async function checkHttps(url, api) {
  const local = api.startsWith("http:");
  if (!url.startsWith("https:") && !(local && url.startsWith("http:"))) {
    return { https_verified: false, why: "the app address is not https" };
  }
  const got = await probe(url);
  if (got.error) return { https_verified: false, why: got.error };
  const answering = !NOT_YET.includes(got.status);
  return {
    https_verified: answering,
    http_status: got.status,
    why: answering ? undefined : `HTTP ${got.status}`,
  };
}

export function deploymentFailed(status) {
  // V's whole report: the cause, the lines that show it, the fix and the next call.
  const { text, ...failure } = status.failure ?? {};
  const report =
    typeof text === "string" ? { failure, report: clean(text, 20_000).trimEnd() } : undefined;
  const detail = [status.error_code, status.message].filter(Boolean).join(": ");
  return new CliError(
    "deploy_failed",
    status.error_code ? clean(status.error_code, 80) : "deploy_failed",
    `the deployment is ${clean(status.state, 20)}${detail ? ` (${clean(detail, 1500)})` : ""}`,
    report
      ? "the report says what to change"
      : status.cause === "platform"
        ? "this looks like V's fault: try again in a few minutes"
        : status.fix
          ? clean(status.fix, 500)
          : "read the message and fix the app",
    report,
  );
}

export async function waitLive({ client, api, id, token, url, timeout }) {
  let deadline = Date.now() + timeout * 1000;
  let seen = "";
  let live = false;
  let why = "";
  let claimed = false;
  for (;;) {
    if (!live) {
      let status;
      try {
        status = await client.status(id, token);
      } catch (e) {
        // A passing server or network trouble does not end the wait.
        if (!["network", "unavailable", "rate_limited"].includes(e.kind)) throw e;
        why = e.message;
      }
      if (status) {
        seen = String(status.state);
        claimed = status.claimed === true;
      }
      if (DEAD.includes(status?.state)) throw deploymentFailed(status);
      if (status?.state === "live") {
        live = true;
        deadline = Math.max(deadline, Date.now() + HTTPS_GRACE_MS);
      }
    }
    if (live) {
      const check = await checkHttps(url, api);
      if (check.https_verified) return { state: "live", claimed, ...check };
      why = check.why;
    }
    if (Date.now() >= deadline) break;
    await sleep(POLL_MS);
  }
  if (live) {
    throw new CliError(
      "wait_timeout",
      "https_not_ready",
      `the app started but its address does not answer over verified HTTPS yet (${clean(why, 100)})`,
      `do not call it live yet: run \`${RUN} status --wait\` in a minute`,
    );
  }
  throw new CliError(
    "wait_timeout",
    "wait_timeout",
    `the deployment is not live yet (${clean(seen || why || "no status", 100)})`,
    `run \`${RUN} status --wait\` to keep waiting`,
  );
}

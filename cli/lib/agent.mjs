// The package version and the User-Agent. The latter names the AI agent the command runs under,
// when it can tell, so V can count which agents bring people: only the family name, nothing about
// the machine or the person. Same markers as backend/bins/cli/src/http/transport.rs.
import { readFileSync } from "node:fs";

export const VERSION = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

/** How to run this CLI again: it is not installed, so a bare `buildonv` is not a command. */
export const RUN = `npx --yes --allow-remote=root https://buildonv.com/cli/buildonv-${VERSION}.tgz`;

const MARKERS = [
  ["CLAUDECODE", "claude-code"],
  ["CURSOR_AGENT", "cursor"],
  ["CODEX_SANDBOX", "codex"],
  ["GEMINI_CLI", "gemini"],
];

export function userAgent(env = process.env) {
  const named = env.VOLO_AGENT?.trim().toLowerCase() ?? "";
  const agent = /^[a-z0-9-]{1,40}$/.test(named) ? named : MARKERS.find(([key]) => env[key])?.[1];
  return agent ? `v-npx/${VERSION} (${agent})` : `v-npx/${VERSION}`;
}

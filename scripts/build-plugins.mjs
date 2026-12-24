#!/usr/bin/env node
// Builds the two plugin packages from what buildonv.com publishes. No dependencies.
//
//   plugins/v-deploy/skills   the Claude plugin's skills (its manifests are kept by hand)
//   openai/v-deploy           the whole ChatGPT and Codex package (generated, do not edit)
//
// The skills of both are written by hand for the tools of V's MCP server, so that no package has the
// agent run a command, read a saved token or download anything. Only the custom domain guide comes
// from the site.
// Hand-written parts (skill bodies, manifest, READMEs) are in plugin-src/.
// Everything is built and checked in memory first, written to a temporary folder and swapped in at
// the end: a failure changes nothing.
// V_SITE=<url> fetches from another copy of the site (to try the failure cases).
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = (process.env.V_SITE || "https://buildonv.com").replace(/\/$/, "");

// ---------- rules ----------

// Addresses in the site's guide that are instructions for an agent: the words naming them are removed.
const DROP_REF = /buildonv\.com\/(llms(-full)?\.txt|openapi\.json|README\.md|skills\/)|\bllms(-full)?\.txt\b/;

// Words that must not be in the ChatGPT package (it may not sell, show plans or take payments).
const MONEY = /(?<![a-z])(pric(e|es|ed|ing)|costs?|pay|pays|paying|payments?|payable|paid|unpaid|plans?|credits?|upgrad(e|es|ed|ing)|checkout|billing|billed|buy|buys|buying|bought|purchas\w*|subscri\w*|stripe|promo(s|tions?|_code)?|sell\w*|sold|charg(e|es|ed|ing)|refund\w*|invoices?|top[- ]?ups?|discounts?|trials?|spend\w*|spent|money)(?![a-z])|US\$|\$\d+\.\d\d\b|\$\d+(?= (a|per) )|\b(a|per) month\b|\b\d+ cents?\b/i;
const MONEY_CASED = /\b(Starter|Pro|Team|Free)\b(?!-)/; // plan names
// The only reviewed uses of those words that the ChatGPT package may keep.
const ALLOWED = [/the current plan does not include it/g, /Never buy or transfer a domain/g, /does not sell anything/g];
const hasMoney = (s) => {
  const t = ALLOWED.reduce((x, re) => x.replace(re, ""), s);
  return MONEY.test(t) || MONEY_CASED.test(t);
};

// ---------- ChatGPT package ----------

// The tools of https://buildonv.com/mcp/chatgpt. A text of that package may name no other.
const TOOLS = new Set([
  "get_started", "search_docs", "platform_status", "guest_deploy", "guest_status", "send_feedback",
  "whoami", "list_projects", "get_project", "deploy_status", "list_deployments", "get_logs",
  "rollback_preview", "list_env", "list_domains", "create_project", "deploy", "redeploy", "rollback",
  "set_env", "delete_env", "add_domain", "verify_domain",
]);
// Other words with an underscore that are not tools. A new one fails the build until reviewed.
const NOT_TOOLS = new Set([
  "manage_domains", "https_pending", "live_deployment_id", "from_deployment_id", "deployment_id",
  "test_cases", "tools_triggered", "expected_behavior", "commerce_description", "release_notes",
  "demo_recording_url", "node_modules", "archive_base64",
]);
// The package collects no credentials, so no text may have the model handle a token.
const CREDENTIALS = /Authorization:?\s*Bearer|start_login|finish_login|app[-_]token|\.config\/volo|VOLO_CONFIG_DIR|XDG_CONFIG_HOME|token file|\$dir\/token|device[ _](login|code)|\b(volo|volo_app)_|\bvmk_|V_FILES_KEY|V_EMAIL_KEY/i;
// Hand-written file in plugin-src -> file in the package. The Claude plugin has its own two skill
// bodies and shares the reference files, without the lines about the no-account deploy: its server
// address (/mcp/claude) does not have those tools.
const GUEST = /\bguest_(deploy|status)\b/;
const SHARED = {
  "openai/app-rules.md": "v-deploy/references/app-rules.md",
  "openai/planning.md": "v-migrate/references/planning.md",
};
const TEXTS = {
  claude: { "claude/v-deploy.md": "v-deploy/SKILL.md", "claude/v-migrate.md": "v-migrate/SKILL.md", ...SHARED },
  openai: { "openai/v-deploy.md": "v-deploy/SKILL.md", "openai/v-migrate.md": "v-migrate/SKILL.md", ...SHARED },
};
// The one site guide kept: the user's side of a custom domain.
const DOMAINS = { source: "custom-domains.md", to: "v-deploy/references/custom-domains.md",
  rules: { dropSection: /^For AI agents$/, drop: (s) => DROP_REF.test(s) || hasMoney(s) } };

// ---------- fetch ----------

class BuildError extends Error {}
const fail = (where, line, why) => {
  throw new BuildError(`${where}:${line}: ${why}`);
};

async function page(path) {
  const url = `${SITE}/${path}`;
  let res, text;
  for (let i = 1; ; i++) {
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: "error" });
      text = await res.text();
      if (res.status < 500 || i === 4) break;
    } catch (e) {
      if (i === 4) fail(url, 1, `cannot fetch: ${e.cause?.message ?? e.message}`);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (res.status !== 200) fail(url, 1, `missing: HTTP ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (!/^text\/(markdown|plain)\b/.test(type) || /^\s*</.test(text))
    fail(url, 1, `answered HTML or another type, not markdown (${type})`);
  if (!text.trim()) fail(url, 1, "empty");
  return text.replace(/\r\n/g, "\n");
}

// ---------- transform ----------

// Splits prose at a separator, but not inside brackets, backticks or double quotes.
function split(text, at) {
  const out = [];
  let depth = 0, tick = false, quote = false, start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "`") tick = !tick;
    else if (tick) continue;
    else if (c === '"') quote = !quote;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    if (depth <= 0 && !tick && !quote) {
      at.lastIndex = i;
      const m = at.exec(text);
      if (m) {
        out.push(text.slice(start, i + m[0].length));
        start = i + m[0].length;
        i = start - 1;
      }
    }
  }
  out.push(text.slice(start));
  return out.filter(Boolean);
}

// Drops the offending clauses inside (parentheses), keeping the rest of the sentence.
function trimParens(line, drop) {
  let out = "";
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== "(" || line[i - 1] === "]") {
      out += line[i];
      continue;
    }
    let d = 1, j = i + 1;
    for (; j < line.length && d; j++) d += line[j] === "(" ? 1 : line[j] === ")" ? -1 : 0;
    if (d) {
      out += line[i];
      continue;
    }
    const inner = line.slice(i + 1, j - 1);
    if (!drop(inner)) out += `(${inner})`;
    else {
      const kept = split(inner, /; |\. /y).filter((c) => !drop(c)).join("").replace(/[;.]\s*$/, "");
      out = kept ? `${out}(${kept})` : out.replace(/ $/, "");
    }
    i = j - 1;
  }
  return out;
}

// One line of prose without what must be dropped, or null when nothing useful is left.
function prose(line, drop) {
  if (!drop(line)) return line;
  if (/^#/.test(line)) return null;
  if (/^\s*\|/.test(line)) return null; // a table row goes as a whole
  // "[a](x) and [the guide](dropped)" keeps the first link
  line = line.replace(/(,| and) \[[^\]]*\]\([^)]*\)/g, (m) => (drop(m) ? "" : m));
  // an error code in a list goes alone, not with the whole list
  line = line
    // every code span is matched in turn, so the pairs of backticks stay in step
    .replace(/(, | or )?(\b\d{3}:? )?`([^`]*)`( \([^()]*\))?/g,
      (m, sep, status, code) => (/credit|plan_limit|unpaid/.test(code) && drop(m) ? "" : m))
    .replace(/: (, | or )/, ": ")
    .replace(/^(\s*- )\. /, "$1");
  const [, lead, body] = /^(\s*(?:[-*]|\d+\.)\s+|\s*(?:>\s*)?)(.*)$/.exec(line);
  const sentences = split(trimParens(body, drop), /[.!?]\**\s+(?=[A-Z`*\[("_0-9])/y);
  // a list item that starts with a dropped "Label: ..." sentence goes whole
  if (/[-*]/.test(lead) && /^\**[A-Z][\w ]{0,20}:/.test(sentences[0] ?? "") && drop(sentences[0])) return null;
  const kept = sentences.filter((s) => !drop(s)).join("").trim();
  return kept.replace(/[\s:,;*-]/g, "") ? lead + kept : null;
}

function transform(text, rules) {
  const out = [];
  let fence = false, skip = 0, gone = 0; // numbered steps removed from the current list
  text = text.replace(/^---\n[\s\S]*?\n---\n+/, "");
  for (let line of text.split("\n")) {
    const mark = /^\s*```/.test(line);
    const head = !fence && !mark && /^(#{1,6}) (.*)$/.exec(line);
    if (head) {
      gone = 0;
      if (skip && head[1].length <= skip) skip = 0;
      if (!skip && rules.dropSection.test(head[2])) skip = head[1].length;
    }
    if (mark) fence = !fence;
    if (skip) continue;
    if (fence || mark) {
      out.push(line);
      continue;
    }
    const kept = prose(line, rules.drop);
    // close the gap a removed step leaves in its numbered list
    const step = /^(\d+)\. /.exec(line)?.[1];
    if (step === "1") gone = 0;
    if (kept === null) gone += step ? 1 : 0;
    else out.push(step ? kept.replace(/^\d+/, step - gone) : kept);
  }
  // tables left with a header only, and runs of blank lines
  return out.join("\n")
    .replace(/(^|\n)\|[^\n]*\n\|[\s:|-]+\|(?=\n(?!\|)|$)/g, "$1")
    .replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// Joins hard-wrapped lines, so that a sentence is judged and removed as a whole. Gives each joined
// line with the number of its first line.
function unwrap(text) {
  const out = [];
  let fence = false;
  text.split("\n").forEach((line, i) => {
    const mark = /^\s*```/.test(line);
    const prev = out.at(-1)?.[1] ?? "";
    const starts = mark || /^\s*($|[-*] |\d+\. |#|\||>)/.test(line);
    if (!fence && !starts && prev.trim() && !/^\s*(#|\||```)/.test(prev)) out.at(-1)[1] = `${prev} ${line.trim()}`;
    else out.push([i + 1, line]);
    if (mark) fence = !fence;
  });
  return out;
}

// Fails on a line of prose that does not end like a sentence: a removal cut it, or the site did.
function whole(file, text) {
  let fence = false;
  text.split("\n").forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    else if (!fence && !/^\s*($|#|\|)/.test(line) && !/[.!?:]["*`)]*$/.test(line))
      fail(file, i + 1, `a cut sentence: ${line.trim().slice(0, 160)}`);
  });
}

// Phrases that would have the model take a credential. This is a word filter, not a proof: the texts
// are still read by a person. A "never" or "not" before the phrase makes it one of the skill's rules.
const SECRET_WORD = "(?:keys?|tokens?|passwords?|secrets?|one-time codes?)";
const ASKS = [
  new RegExp(`\\b(?:paste[sd]?|type|send|share|provide|enter|ask\\w*\\b[^.]{0,40}?\\bfor)\\b[^.]{0,60}?\\b${SECRET_WORD}\\b`, "i"),
  new RegExp(`\\b${SECRET_WORD}\\b[^.]{0,60}?\\bset_env\\b|\\bset_env\\b[^.]{0,60}?\\b${SECRET_WORD}\\b`, "i"),
];
function checkAsks(file, text) {
  const lines = file.endsWith(".md") ? unwrap(text) : text.split("\n").map((l, i) => [i + 1, l]);
  for (const [n, line] of lines)
    for (const sentence of line.split(/(?<=[.!?]["*`)]*)\s+/)) {
      const bad = /\bbearer\b/i.test(sentence) || ASKS.some((re) => {
        const m = re.exec(sentence);
        return m && !/\b(never|not|no)\b/i.test(sentence.slice(0, m.index + m[0].length)) && !/\brefus/i.test(sentence);
      });
      if (bad) fail(file, n, `has the model handle a credential: ${sentence.trim().slice(0, 160)}`);
    }
}

// ---------- check ----------

const PEOPLE_AND_APIS = /^(\/(v1(\/.*)?|mcp(\/(chatgpt|claude))?|oauth\/.*|pricing\/?|terms\/?|privacy\/?|contact|device.*|status|app-login\/.*|billing|starters\/.*|f\/.*)?)?\/?$/;
const OUTSIDE = /llms(-full)?\.txt|openapi\.json|\.claude\/skills|\/plugin (marketplace|install)\b|\bv\.tgz\b|https?:\/\/[^\s)"'`<>]*(\.(md|mdc|txt)\b|\/skills?\/)/;
// What the Claude plugin's skills may not have the agent do: run a download, or read a credential.
const COMMANDS = /\b(curl|wget|npx)\b|\$\{?[A-Z][A-Z0-9_]{2,}|\.config\/volo|Authorization:?\s*Bearer/;

// The only other hosts a generated file may link to. A new one fails the build until reviewed.
const HOSTS = new Set(["buildonv.com", "agent-plugins.org", "your-domain", "example.com", "www.example.com"]);
const REPO = /^https:\/\/github\.com\/v60ai\//;

function checkHosts(line, at) {
  for (const m of line.matchAll(/(?:https?|wss?|ftp):\/\/[^\s"'`<>()\[\]]+/gi)) {
    const host = m[0].replace(/^\w+:\/\//, "").split(/[\/?#]/)[0].replace(/(:(\d+|PORT))?[.,;:!*]*$/, "").toLowerCase();
    if (/^[${]/.test(host) || HOSTS.has(host) || REPO.test(m[0])) continue;
    at(`link to a host that is not on the list (${host})`);
  }
}

function check(files, kind) {
  for (const [file, text] of files) {
    if (Buffer.isBuffer(text) || file === "LICENSE") continue;
    checkAsks(file, text);
    const skill = file.startsWith("skills/");
    text.split("\n").forEach((line, i) => {
      const at = (why) => fail(file, i + 1, `${why}: ${line.trim().slice(0, 160)}`);
      checkHosts(line, at);
      if (kind === "openai" && hasMoney(line)) at("a plan, price, credit, upgrade or payment word");
      if (kind === "claude" && GUEST.test(line)) at("a tool that publishes without an account");
      if (CREDENTIALS.test(line)) at("a credential or sign-in the model must not handle");
      // both packages use the server's tools only
      for (const [word] of line.matchAll(/\b[a-z]+(?:_[a-z0-9]+)+\b/g))
        if (!TOOLS.has(word) && !NOT_TOOLS.has(word)) at(`names a tool the server does not have (${word})`);
      const listed = /"tools_triggered": "([^"]*)"/.exec(line)?.[1];
      for (const word of listed?.split(", ") ?? [])
        if (!TOOLS.has(word)) at(`names a tool the server does not have (${word})`);
      if (!skill) return; // READMEs and manifests link to pages for people
      if (kind === "claude" && COMMANDS.test(line)) at("a download command, variable or credential");
      if (OUTSIDE.test(line)) at("outside instruction link");
      if (/gives? (it|the (API )?(key|token)) to you/i.test(line)) at("asks for a key in the chat");
      for (const m of line.matchAll(/buildonv\.com(\/[^\s)"'`<>\]]*)?/g))
        if (!PEOPLE_AND_APIS.test((m[1] ?? "").replace(/[?#].*|[.,;:]+$/g, ""))) at("outside instruction link");
      for (const m of line.matchAll(/\]\((?!https?:|#|mailto:)([^)\s]+\.md)\)/g))
        if (!files.has(posix.join(posix.dirname(file), m[1]))) at(`link to a file that is not in the package (${m[1]})`);
    });
  }
}

// ---------- build ----------

const src = (p) => readFileSync(join(ROOT, p), "utf8");

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

// The committed version, one patch higher when the files differ from the committed ones, so that
// installed copies get the change. plugin-src or the floor below can set a higher one.
function version(floor, committed, dir, files) {
  const num = (v) => v.split(".").map(Number);
  const higher = (a, b) => num(a).map((n, i) => n - num(b)[i]).find((d) => d) > 0;
  if (!committed || higher(floor, committed)) return floor;
  const base = join(ROOT, dir);
  const old = walk(base).map((f) => posix.relative(base, f));
  const next = [...files.keys()];
  // the version line of the manifest is not a change by itself
  const bytes = (f, data) => (f === "plugin.json" ? Buffer.from(String(data).replace(/"version": "[^"]+"/, "")) : Buffer.from(data));
  const same = old.length === next.length &&
    next.every((f) => old.includes(f) && bytes(f, files.get(f)).equals(bytes(f, readFileSync(join(base, f)))));
  if (same) return committed;
  const [a, b, c] = num(committed);
  return `${a}.${b}.${c + 1}`;
}

// The skill files of one package: the hand-written texts and the custom domain guide.
function skills(kind, domains) {
  const files = new Map(Object.entries(TEXTS[kind]).map(([from, to]) => [`skills/${to}`, src(`plugin-src/${from}`)]));
  files.set(`skills/${DOMAINS.to}`, domains);
  if (kind === "claude")
    for (const to of Object.values(SHARED))
      files.set(`skills/${to}`, files.get(`skills/${to}`).split("\n").filter((l) => !GUEST.test(l)).join("\n"));
  return files;
}

// Writes every output (a folder as a map of files, or one file) into a temporary folder, then moves
// each into place. A failure on the way puts back what was there.
function swap(outputs) {
  const tmp = join(ROOT, ".build-tmp");
  const done = [];
  rmSync(tmp, { recursive: true, force: true });
  try {
    outputs.forEach(([, data], i) => {
      const files = data instanceof Map ? [...data].map(([f, d]) => [join(tmp, "new", String(i), f), d]) : [[join(tmp, "new", String(i)), data]];
      for (const [to, d] of files) {
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, d);
      }
    });
    mkdirSync(join(tmp, "old"));
    outputs.forEach(([path], i) => {
      const to = join(ROOT, path), old = join(tmp, "old", String(i)), had = existsSync(to);
      if (had) renameSync(to, old);
      done.push([to, had ? old : null]);
      mkdirSync(dirname(to), { recursive: true });
      renameSync(join(tmp, "new", String(i)), to);
    });
  } catch (e) {
    for (const [to, old] of done.reverse()) {
      rmSync(to, { recursive: true, force: true });
      if (old) renameSync(old, to);
    }
    throw new BuildError(`${e.path ?? "write"}:1: cannot write: ${e.message}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function main() {
  const joined = unwrap(await page(DOMAINS.source)).map(([, line]) => line).join("\n");
  const domains = transform(joined, DOMAINS.rules);
  whole(`skills/${DOMAINS.to}`, domains);

  // Claude plugin: only skills/ is generated
  const claudeDir = "plugins/v-deploy";
  const claude = skills("claude", domains);
  check(claude, "claude");

  // Claude version: raised when the skills, an MCP server entry or the README change
  const manifests = [`${claudeDir}/.claude-plugin/plugin.json`, `${claudeDir}/plugin.json`];
  const inSkills = new Map([...claude].map(([f, t]) => [f.slice("skills/".length), t]));
  // kept outside the plugin: the directory accepts only documents, data and images inside it
  const hashFile = "plugin-src/claude/.inputs.sha256";
  const hash = createHash("sha256").update(src(`${claudeDir}/.mcp.json`)).update("\0").update(src(`${claudeDir}/README.md`)).update("\0").update(src(`${claudeDir}/mcp.json`)).digest("hex") + "\n";
  const current = JSON.parse(src(manifests[0])).version;
  let next = version("0.3.0", current, `${claudeDir}/skills`, inSkills);
  if (next === current && existsSync(join(ROOT, hashFile)) && src(hashFile) !== hash)
    next = current.replace(/\d+$/, (n) => Number(n) + 1);
  const outputs = [
    [`${claudeDir}/skills`, inSkills],
    [hashFile, hash],
    ...manifests.map((m) => [m, src(m).replace(/("version": )"[^"]+"/, `$1"${next}"`)]),
  ];

  // a ChatGPT package that cannot be built does not hold back the Claude plugin
  let openai, failed;
  try {
    openai = chatgpt(domains, claudeDir);
    outputs.push(["openai/v-deploy", openai.files]);
  } catch (e) {
    failed = e;
  }

  // the checks passed: write
  swap(outputs);
  console.log(`Claude plugin ${next}: ${claude.size} skill files.`);
  if (failed) {
    console.error(`ChatGPT package not built, left as it was; the Claude plugin was written\n${failed instanceof BuildError ? failed.message : failed.stack}`);
    process.exitCode = 2; // publish.yml commits the Claude plugin on this code
  } else console.log(`ChatGPT package ${openai.version}: ${openai.files.size} files.`);
}

// ChatGPT and Codex package: everything is generated
function chatgpt(domains, claudeDir) {
  const openaiDir = "openai/v-deploy";
  const openai = skills("openai", domains);
  openai.set("mcp.json", src("plugin-src/openai/mcp.json"));
  openai.set("README.md", src("plugin-src/openai/README.md"));
  openai.set("LICENSE", src("LICENSE"));
  openai.set("assets/icon.png", readFileSync(join(ROOT, claudeDir, ".claude-plugin/icon.png")));
  const manifest = JSON.parse(src("plugin-src/openai/plugin.json"));
  const committed = join(ROOT, openaiDir, "plugin.json");
  const old = existsSync(committed) ? JSON.parse(readFileSync(committed)).version : null;
  openai.set("plugin.json", JSON.stringify(manifest, null, 2) + "\n");
  manifest.version = version(manifest.version, old, openaiDir, openai);
  openai.set("plugin.json", JSON.stringify(manifest, null, 2) + "\n");
  check(openai, "openai");
  return { files: openai, version: manifest.version };
}

main().catch((e) => {
  console.error(e instanceof BuildError ? `plugin build failed, nothing written\n${e.message}` : e);
  process.exit(1);
});

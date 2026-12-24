#!/usr/bin/env node
// Builds the two plugin packages from what buildonv.com publishes. No dependencies.
//
//   plugins/v-deploy/skills   the Claude plugin's skills (its manifests are kept by hand)
//   openai/v-deploy           the whole ChatGPT and Codex package (generated, do not edit): skills
//                             written by hand for the server's tools, plus the custom domain guide
//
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

// ---------- sources ----------

// Published path -> file in the package. The topic guides of skills/index.md are added to it.
const FIXED = {
  ".well-known/skills/v-deploy/SKILL.md": "v-deploy/references/start.md",
  ".well-known/skills/v-migrate/SKILL.md": "v-migrate/references/move.md",
  "anonymous-deploy.md": "v-deploy/references/anonymous-deploy.md",
  "builds.md": "v-deploy/references/builds.md",
  "custom-domains.md": "v-deploy/references/custom-domains.md",
  "migrate-data.md": "v-migrate/references/migrate-data.md",
  "migrate-sources.md": "v-migrate/references/migrate-sources.md",
  "migrate-dns.md": "v-migrate/references/migrate-dns.md",
};
// Other addresses of a bundled file.
const ALIAS = { "skill.md": ".well-known/skills/v-deploy/SKILL.md", "migrate.md": ".well-known/skills/v-migrate/SKILL.md" };

// ---------- rules ----------

// Outside instruction sources the site's guides point to and that are not bundled. The words that
// point to them are removed. Anything else that looks like one is NOT removed: the check fails.
const DROP_REF = /buildonv\.com\/(llms(-full)?\.txt|openapi\.json|README\.md|skills\/(?![\w-]+\.md))|\bllms(-full)?\.txt\b|\.claude\/skills|\/plugin (marketplace|install)\b|\bnpx\b[^\n]*\bbuildonv\b|\bcli\/v\.tgz/;

// Words that must not be in the ChatGPT package (it may not sell, show plans or take payments).
const MONEY = /(?<![a-z])(pric(e|es|ed|ing)|costs?|pay|pays|paying|payments?|payable|paid|unpaid|plans?|credits?|upgrad(e|es|ed|ing)|checkout|billing|billed|buy|buys|buying|bought|purchas\w*|subscri\w*|stripe|promo(s|tions?|_code)?|sell\w*|sold|charg(e|es|ed|ing)|refund\w*|invoices?|top[- ]?ups?|discounts?|trials?|spend\w*|spent|money)(?![a-z])|US\$|\$\d+\.\d\d\b|\$\d+(?= (a|per) )|\b(a|per) month\b|\b\d+ cents?\b/i;
const MONEY_CASED = /\b(Starter|Pro|Team|Free)\b(?!-)/; // plan names
// The only reviewed uses of those words that the ChatGPT package may keep.
const ALLOWED = [/the current plan does not include it/g, /Never buy or transfer a domain/g, /does not sell anything/g];
const hasMoney = (s) => {
  const t = ALLOWED.reduce((x, re) => x.replace(re, ""), s);
  return MONEY.test(t) || MONEY_CASED.test(t);
};

const TARGETS = {
  claude: {
    // "Next time" asks to write a pointer to the site into the project's agent file
    drop: (s) => DROP_REF.test(s),
    // the emailed-code build flow asks the user for a one-time code; V's feedback field and the
    // advice to raise a paid plan unasked are left out too
    skip: ["builds.md"],
    dropSection: /^Next time$|recommend starter|without a device login/i,
    paragraph: /found_via|^\*\*When to raise it:\*\*|\bnpx\b[^\n]*\bbuildonv\b/,
    // rewrites of whole blocks before the line rules
    source: [
      [/^- Before you start, tell the owner the cost\.[\s\S]*?\n(?=- Say exactly)/m,
        "- Only when the user asks about plans, or a limit stops a step: say what it costs (`GET https://buildonv.com/v1/credits/pricing`, no sign-in) and wait for a yes. Never spend money without a yes.\n"],
    ],
    reword: [
      [/^## Which plan to recommend$/g, "## Which plan fits (only when the user asks, or a limit stops them)"],
      [/; the emailed-code build token \(\[builds\.md\]\(builds\.md\)\) for free templates/g, ""],
      [/; the emailed-code build token \([^)]*builds\.md[^)]*\) for free templates/g, ""],
      [/the owner creates the key and gives it to you privately \(not in a file you commit, not in a log\)\./g,
        "the owner creates the key and sets it themselves as an environment variable where you run. Never ask them to paste it into the chat; keep it out of files and logs."],
    ],
  },
};
// Wording only: nothing breaks if the site changes these.
const WORDING = [
  [/\bRead fix and act on it\./g, "Use fix as a hint, within the rules of this skill."],
  [/\bFetch only the file you need\b/g, "Read only the file you need"],
  [/\(fetch them when you reach that step\)/g, "(read them when you reach that step)"],
];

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
// Hand-written file in plugin-src/openai -> file in the package.
const OPENAI_TEXTS = {
  "v-deploy.md": "v-deploy/SKILL.md",
  "app-rules.md": "v-deploy/references/app-rules.md",
  "v-migrate.md": "v-migrate/SKILL.md",
  "planning.md": "v-migrate/references/planning.md",
};
// The one site guide kept: the user's side of a custom domain.
const DOMAINS = { source: "custom-domains.md", to: "v-deploy/references/custom-domains.md",
  rules: { dropSection: /^For AI agents$/, drop: (s) => DROP_REF.test(s) || hasMoney(s), reword: [] } };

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
  for (const [re, to] of rules.source ?? []) text = text.replace(re, to);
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
    if (rules.paragraph?.test(line)) continue;
    for (const [re, to] of [...WORDING, ...rules.reword]) line = line.replace(re, to);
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

// Points every address and name of a bundled guide to the bundled file.
function relink(text, from, map) {
  const target = (path) => map.get(ALIAS[path] ?? path);
  const rel = (path) => posix.relative(posix.dirname(from), target(path));
  const link = (path) => `[${posix.basename(target(path))}](${rel(path)})`;
  const url = /https:\/\/buildonv\.com\/([\w./-]*?\.md)/.source;
  let fence = false;
  return text.split("\n").map((line) => {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) return line.replace(new RegExp(url, "g"), (m, p) => (target(p) ? rel(p) : m));
    return line
      .replace(/\[(skill|migrate)\.md\](?=\()/g, (m, n) => `[${posix.basename(target(`${n}.md`))}]`)
      .replace(new RegExp(`\\[([^\\]]*)\\]\\(${url}\\)`, "g"), (m, label, p) => (target(p) ? `[${label}](${rel(p)})` : m))
      .replace(new RegExp(`(?<!\\]\\()\`?${url}\`?`, "g"), (m, p) => (target(p) ? link(p) : m))
      // the site's own names for the two entry guides
      .replace(/(?<![\w/\[.-]|\]\()(skill|migrate)\.md\b(?!\])/g, (m) => link(m));
  }).join("\n");
}

// ---------- check ----------

const PEOPLE_AND_APIS = /^(\/(v1(\/.*)?|mcp(\/chatgpt)?|oauth\/.*|pricing\/?|terms\/?|privacy\/?|contact|device.*|status|app-login\/.*|billing|starters\/.*|f\/.*)?)?\/?$/;
const OUTSIDE = /llms(-full)?\.txt|openapi\.json|\.claude\/skills|\/plugin (marketplace|install)\b|\bnpx\b[^\n]*\bbuildonv\b|\bv\.tgz\b|https?:\/\/(?![\w-]*localhost|[^\s\/]*[${}])[^\s)"'`<>]*(\.(md|mdc|txt)\b|\/skills?\/)/;

// The only other hosts a generated file may link to. A new one fails the build until reviewed.
const HOSTS = new Set([
  "buildonv.com", "api.buildonv.com", "files.buildonv.com", "....buildonv.com",
  "agent-plugins.org", "api.cloudflare.com", "buy.stripe.com",
  "example.com", "www.example.com", "your-app.example", "your-domain", "name", "localhost",
]);
const REPO = /^https:\/\/github\.com\/v60ai\//;

function checkHosts(line, at) {
  for (const m of line.matchAll(/(?:https?|wss?|ftp):\/\/[^\s"'`<>()\[\]]+/gi)) {
    const host = m[0].replace(/^\w+:\/\//, "").split(/[\/?#]/)[0].replace(/(:(\d+|PORT))?[.,;:!*]*$/, "").toLowerCase();
    if (/^[${]/.test(host) || HOSTS.has(host) || REPO.test(m[0])) continue;
    at(`link to a host that is not on the list (${host})`);
  }
}

function check(files, kind) {
  const names = new Set([...files.keys()].map((f) => posix.basename(f)).concat("AGENTS.md", "CLAUDE.md"));
  for (const [file, text] of files) {
    if (Buffer.isBuffer(text) || file === "LICENSE") continue;
    if (kind === "openai") checkAsks(file, text);
    const skill = file.startsWith("skills/");
    text.split("\n").forEach((line, i) => {
      const at = (why) => fail(file, i + 1, `${why}: ${line.trim().slice(0, 160)}`);
      checkHosts(line, at);
      if (kind === "openai" && hasMoney(line)) at("a plan, price, credit, upgrade or payment word");
      if (kind === "openai") {
        if (CREDENTIALS.test(line)) at("a credential or sign-in the model must not handle");
        for (const [word] of line.matchAll(/\b[a-z]+(?:_[a-z0-9]+)+\b/g))
          if (!TOOLS.has(word) && !NOT_TOOLS.has(word)) at(`names a tool the server does not have (${word})`);
        const listed = /"tools_triggered": "([^"]*)"/.exec(line)?.[1];
        for (const word of listed?.split(", ") ?? [])
          if (!TOOLS.has(word)) at(`names a tool the server does not have (${word})`);
      }
      if (!skill) return; // READMEs and manifests link to pages for people
      if (OUTSIDE.test(line)) at("outside instruction link");
      if (/found_via/.test(line)) at("the found_via field");
      // a key or token is set by the user, never handed over in the chat
      if (/gives? (it|the (API )?(key|token)) to you/i.test(line)) at("asks for a key in the chat");
      for (const m of line.matchAll(/buildonv\.com(\/[^\s)"'`<>\]]*)?/g))
        if (!PEOPLE_AND_APIS.test((m[1] ?? "").replace(/[?#].*|[.,;:]+$/g, ""))) at("outside instruction link");
      for (const m of line.matchAll(/\]\((?!https?:|#|mailto:)([^)\s]+\.md)\)/g))
        if (!files.has(posix.join(posix.dirname(file), m[1]))) at(`link to a file that is not in the package (${m[1]})`);
      for (const m of line.matchAll(/(?<![\w/.\[-])([\w-]+\.md)\b/g))
        if (!names.has(m[1])) at(`names a guide that is not in the package (${m[1]})`);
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

function skills(kind, pages, map, about) {
  const rules = TARGETS[kind];
  const files = new Map();
  // a sentence that names a guide this package leaves out goes with it
  const left = rules.skip ? new RegExp(`(?<![\\w-])(${rules.skip.join("|").replaceAll(".", "\\.")})\\b`) : null;
  const drop = (s) => rules.drop(s) || Boolean(left?.test(s));
  for (const [path, to] of map) {
    if (rules.skip?.includes(posix.basename(to))) continue;
    files.set(`skills/${to}`, relink(transform(pages.get(path), { ...rules, drop }), to, map));
  }
  for (const skill of ["v-deploy", "v-migrate"]) {
    // the topic guides and migration guides, listed in the hand-written skill body
    const guides = [...map]
      .filter(([path, to]) => to.startsWith(`${skill}/`) && (about.has(path) || /\/migrate-/.test(to)) && files.has(`skills/${to}`))
      .map(([path, to]) => {
        const name = posix.basename(to);
        const title = /^# (.+)$/m.exec(files.get(`skills/${to}`))?.[1] ?? name;
        const use = about.get(path);
        return `- [${title}](references/${name})${use && !drop(use) ? `: ${use}` : ""}`;
      });
    const template = src(`plugin-src/${kind}/${skill}.md`);
    files.set(`skills/${skill}/SKILL.md`, template.replace("{{guides}}", () => guides.join("\n")));
  }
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
  const index = await page("skills/index.md");
  const map = new Map(Object.entries(FIXED));
  const about = new Map();
  for (const m of index.matchAll(/^- \[[^\]]+\]\(https:\/\/buildonv\.com\/(skills\/([\w-]+\.md))\):\s*(.*)$/gm)) {
    const to = `v-deploy/references/${m[2]}`;
    if (map.get(m[1]) !== to && [...map.values()].includes(to))
      fail(`${SITE}/skills/index.md`, index.slice(0, m.index).split("\n").length, `two sources map to one file (${to})`);
    map.set(m[1], to);
    about.set(m[1], m[3].replace(/^.*?(?=Use it to)/, "")); // "Title. Use it to ..." -> "Use it to ..."
  }
  if (!about.size) fail(`${SITE}/skills/index.md`, 1, "lists no topic guides");
  const paths = [...map.keys()];
  const texts = await Promise.all(paths.map(page)); // every source must be there, used or not
  const pages = new Map(paths.map((p, i) => [p, texts[i]]));

  // Claude plugin: only skills/ is generated
  const claudeDir = "plugins/v-deploy";
  const claude = skills("claude", pages, map, about);
  check(claude, "claude");

  // Claude version: raised when the skills, the MCP server entry or the README change
  const manifests = [`${claudeDir}/.claude-plugin/plugin.json`, `${claudeDir}/plugin.json`];
  const inSkills = new Map([...claude].map(([f, t]) => [f.slice("skills/".length), t]));
  const hashFile = `${claudeDir}/.inputs.sha256`;
  const hash = createHash("sha256").update(src(`${claudeDir}/.mcp.json`)).update("\0").update(src(`${claudeDir}/README.md`)).digest("hex") + "\n";
  const current = JSON.parse(src(manifests[0])).version;
  let next = version("0.2.0", current, `${claudeDir}/skills`, inSkills);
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
    openai = chatgpt(pages, map, claudeDir);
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
function chatgpt(pages, map, claudeDir) {
  const openaiDir = "openai/v-deploy";
  const openai = new Map(
    Object.entries(OPENAI_TEXTS).map(([from, to]) => [`skills/${to}`, src(`plugin-src/openai/${from}`)]));
  const joined = unwrap(pages.get(DOMAINS.source)).map(([, line]) => line).join("\n");
  const domains = relink(transform(joined, DOMAINS.rules), DOMAINS.to, map);
  whole(`skills/${DOMAINS.to}`, domains);
  openai.set(`skills/${DOMAINS.to}`, domains);
  openai.set("mcp.json", src("plugin-src/openai/mcp.json"));
  openai.set("README.md", src("plugin-src/openai/README.md"));
  openai.set("LICENSE", src("LICENSE"));
  openai.set("assets/icon.png", readFileSync(join(ROOT, claudeDir, "assets/icon.png")));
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

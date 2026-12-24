#!/usr/bin/env node
// Builds the two plugin packages from what buildonv.com publishes. No dependencies.
//
//   plugins/v-deploy/skills   the Claude plugin's skills (its manifests are kept by hand)
//   openai/v-deploy           the whole ChatGPT and Codex package (generated, do not edit)
//
// Hand-written parts (skill bodies, manifest, READMEs) are in plugin-src/.
// Everything is built and checked in memory first: a failure writes nothing.
// V_SITE=<url> fetches from another copy of the site (to try the failure cases).
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync } from "node:fs";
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
const ALLOWED = [/the current plan does not include it/g, /cannot plan the build/g, /railpack_plan_failed/g, /does not sell anything/g];
const hasMoney = (s) => {
  const t = ALLOWED.reduce((x, re) => x.replace(re, ""), s);
  return MONEY.test(t) || MONEY_CASED.test(t);
};

const TARGETS = {
  claude: {
    dropSection: /^Next time$/, // asks to write a pointer to the site into the project's agent file
    drop: (s) => DROP_REF.test(s),
    paragraph: /\bnpx\b[^\n]*\bbuildonv\b/,
  },
  openai: {
    money: true,
    skip: ["billing.md", "app-payments.md", "builds.md"], // selling, and asking for an emailed one-time code
    dropSection: /^Next time$|which plan|recommend starter|recipe: sign the user up|option a:|marketplace|without a device login|gaps for agents/i,
    // lines that are about one thing only, so nothing of them is kept
    paragraph: /found_via|send_feedback|\/v1\/feedback|When to use V|\bnpx\b[^\n]*\bbuildonv\b/,
    drop: (s) =>
      DROP_REF.test(s) || hasMoney(s) ||
      /send_feedback|\/v1\/feedback|found_via|API token|key from your DNS|When to use V|buildonv\.com\/mcp(?!\/chatgpt)/.test(s),
  },
};

// Keeps the sentences around a removed word readable. If the site rewrites them they are not
// replaced, and the sentence with the word is removed as a whole.
const REWORD = [
  [/only does three things:/g, "only does two things:"],
  [/ pay if a paid plan is needed, and/g, " and"],
  [/, the deploy is refunded, so/g, ", so"],
  [/need their own plan/g, "need separate work"],
  [/the paid plans have "Export code"/g, 'there is "Export code"'],
  [/ Tell the owner before you add one\./g, ""],
  [/\bPrefer MCP\? /g, ""],
];

// Money inside shell blocks cannot be removed by the sentence, so these optional promo-code parts
// are matched exactly. If the site rewrites them, the word check fails and names the line.
const CODE_EDITS = [
  [/ PROMO=[A-Z0-9]+/g, ""],
  [/ --arg p "\${PROMO:-\}"/g, ""],
  [/ \+ \(if \$p != "" then \{promo_code: \$p\} else \{\} end\)/g, ""],
  [/; jq -r '\(\.promo \/\/ empty[^']*' "\$f"/g, ""],
  [/ \${PROMO:\+--form-string promo_code="\$PROMO"\}/g, ""],
];
// Wording only: nothing breaks if the site changes these.
const WORDING = [
  [/\bFetch only the file you need\b/g, "Read only the file you need"],
  [/\(fetch them when you reach that step\)/g, "(read them when you reach that step)"],
];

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
    .replace(/(, | or )?(\b\d{3}:? )?`[^`]*(credit|plan_limit|unpaid)[^`]*`/g, (m) => (drop(m) ? "" : m))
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
  let fence = false, skip = 0;
  text = text.replace(/^---\n[\s\S]*?\n---\n+/, "");
  if (rules.money) text = unwrap(text);
  for (let line of text.split("\n")) {
    const mark = /^\s*```/.test(line);
    const head = !fence && !mark && /^(#{1,6}) (.*)$/.exec(line);
    if (head) {
      if (skip && head[1].length <= skip) skip = 0;
      if (!skip && (rules.dropSection.test(head[2]) || (rules.money && hasMoney(head[2])))) skip = head[1].length;
    }
    if (mark) fence = !fence;
    if (skip) continue;
    if (fence || mark) {
      if (rules.money) {
        for (const [re, to] of CODE_EDITS) line = line.replace(re, to);
        // shell comments may go; commands stay and are checked
        if (/^\s*#/.test(line) && !mark && rules.drop(line)) continue;
        line = line.replace(/\s+# [^'"`]*$/, (m) => (rules.drop(m) ? "" : m));
      }
      out.push(line);
      continue;
    }
    if (rules.paragraph?.test(line)) continue;
    for (const [re, to] of rules.money ? [...WORDING, ...REWORD] : WORDING) line = line.replace(re, to);
    const kept = prose(line, rules.drop);
    if (kept !== null) out.push(kept);
  }
  // tables left with a header only, and runs of blank lines
  return out.join("\n")
    .replace(/(^|\n)\|[^\n]*\n\|[\s:|-]+\|(?=\n(?!\|)|$)/g, "$1")
    .replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// Joins hard-wrapped lines, so that a sentence is judged and removed as a whole.
function unwrap(text) {
  const out = [];
  let fence = false;
  for (const line of text.split("\n")) {
    const mark = /^\s*```/.test(line);
    const prev = out.at(-1) ?? "";
    const starts = mark || /^\s*($|[-*] |\d+\. |#|\||>)/.test(line);
    if (!fence && !starts && prev.trim() && !/^\s*(#|\||```)/.test(prev)) out[out.length - 1] = `${prev} ${line.trim()}`;
    else out.push(line);
    if (mark) fence = !fence;
  }
  return out.join("\n");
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

function check(files, kind) {
  const names = new Set([...files.keys()].map((f) => posix.basename(f)).concat("AGENTS.md", "CLAUDE.md"));
  for (const [file, text] of files) {
    if (Buffer.isBuffer(text) || file === "LICENSE") continue;
    const skill = file.startsWith("skills/");
    text.split("\n").forEach((line, i) => {
      const at = (why) => fail(file, i + 1, `${why}: ${line.trim().slice(0, 160)}`);
      if (kind === "openai" && hasMoney(line)) at("a plan, price, credit, upgrade or payment word");
      if (!skill) return; // READMEs and manifests link to pages for people
      if (OUTSIDE.test(line)) at("outside instruction link");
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
  const old = walk(base).map((f) => posix.relative(base, f)).filter((f) => f !== "plugin.json");
  const next = [...files.keys()].filter((f) => f !== "plugin.json");
  const same = old.length === next.length &&
    next.every((f) => old.includes(f) && Buffer.from(files.get(f)).equals(readFileSync(join(base, f))));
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

async function main() {
  const index = await page("skills/index.md");
  const map = new Map(Object.entries(FIXED));
  const about = new Map();
  for (const m of index.matchAll(/^- \[[^\]]+\]\(https:\/\/buildonv\.com\/(skills\/([\w-]+\.md))\):\s*(.*)$/gm)) {
    map.set(m[1], `v-deploy/references/${m[2]}`);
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

  // ChatGPT and Codex package: everything is generated
  const openaiDir = "openai/v-deploy";
  const openai = skills("openai", pages, map, about);
  openai.set("mcp.json", src("plugin-src/openai/mcp.json"));
  openai.set("README.md", src("plugin-src/openai/README.md"));
  openai.set("LICENSE", src("LICENSE"));
  openai.set("assets/icon.png", readFileSync(join(ROOT, claudeDir, "assets/icon.png")));
  const manifest = JSON.parse(src("plugin-src/openai/plugin.json"));
  const committed = join(ROOT, openaiDir, "plugin.json");
  const old = existsSync(committed) ? JSON.parse(readFileSync(committed)).version : null;
  manifest.version = version(manifest.version, old, openaiDir, openai);
  openai.set("plugin.json", JSON.stringify(manifest, null, 2) + "\n");
  check(openai, "openai");

  // Claude version: raised when the skills change
  const manifests = [`${claudeDir}/.claude-plugin/plugin.json`, `${claudeDir}/plugin.json`];
  const inSkills = new Map([...claude].map(([f, t]) => [f.slice("skills/".length), t]));
  const next = version("0.2.0", JSON.parse(src(manifests[0])).version, `${claudeDir}/skills`, inSkills);

  // all checks passed: write
  for (const [dir, files, clear] of [[claudeDir, claude, `${claudeDir}/skills`], [openaiDir, openai, openaiDir]]) {
    rmSync(join(ROOT, clear), { recursive: true, force: true });
    for (const [f, data] of files) {
      mkdirSync(dirname(join(ROOT, dir, f)), { recursive: true });
      writeFileSync(join(ROOT, dir, f), data);
    }
  }
  for (const m of manifests) writeFileSync(join(ROOT, m), src(m).replace(/("version": )"[^"]+"/, `$1"${next}"`));
  console.log(`Claude plugin ${next}: ${claude.size} skill files. ChatGPT package ${manifest.version}: ${openai.size} files.`);
}

main().catch((e) => {
  console.error(e instanceof BuildError ? `plugin build failed, nothing written\n${e.message}` : e);
  process.exit(1);
});

// retrieval — "talk to my repos" without an API key.
// Grounded, extractive answers over gitreverse specs + on-demand file reads.
import * as store from "./store.js";
import * as gh from "./github.js";

const STOP = new Set(
  ("the a an and or of to in on for with my our your me i is are was were do does did how what why when where which who " +
    "can could should would will repo repos repo's project code file files please tell show give need want about into from " +
    "this that these those it its as at by be been being have has had not no yes all any some more most other than then " +
    "there here use using used work works working build builds built thing things stuff").split(" "),
);

export function tokenize(text) {
  return [...new Set(
    String(text || "")
      .toLowerCase()
      .split(/[^a-z0-9_./-]+/)
      .filter((t) => t.length > 2 && !STOP.has(t)),
  )];
}

function scoreText(tokens, text, weight = 1) {
  if (!text) return 0;
  const lower = String(text).toLowerCase();
  let score = 0;
  for (const t of tokens) {
    if (!lower.includes(t)) continue;
    score += weight * (lower.startsWith(t) ? 1.5 : 1);
  }
  return score;
}

const INTENTS = [
  { intent: "api", words: ["api", "endpoint", "endpoints", "route", "routes", "rest", "graphql", "handler", "http"] },
  { intent: "deps", words: ["depend", "dependencies", "package", "packages", "library", "libraries", "npm", "pip", "modules"] },
  { intent: "run", words: ["run", "start", "install", "command", "commands", "script", "scripts", "deploy", "build", "dev"] },
  { intent: "env", words: ["env", "environment", "secret", "secrets", "key", "keys", "variable", "variables", "config"] },
  { intent: "risks", words: ["risk", "risks", "problem", "problems", "wrong", "broken", "issue", "issues", "missing", "tech", "debt", "security"] },
  { intent: "files", words: ["file", "files", "where", "path", "structure", "layout", "folder", "directory", "tree"] },
  { intent: "plan", words: ["plan", "build", "ship", "r2n", "next", "steps", "roadmap", "approach"] },
  { intent: "compare", words: ["compare", "difference", "versus", "vs", "better", "overlap", "similar"] },
  { intent: "overview", words: ["overview", "summary", "about", "what", "describe", "explain", "purpose", "does"] },
];

export function detectIntent(message) {
  const tokens = tokenize(message);
  for (const { intent, words } of INTENTS) {
    if (tokens.some((t) => words.some((w) => t === w || t.startsWith(w)))) return intent;
  }
  return "search";
}

export function resolveSpecs(repoRefs) {
  if (typeof repoRefs === "string") repoRefs = [repoRefs];
  const all = store.listRepoSpecs();
  if (!repoRefs || !repoRefs.length) return all;
  const out = [];
  for (const ref of repoRefs) {
    const clean = String(ref).toLowerCase().replace(/^\/+|\/+$/g, "");
    const hit =
      all.find((s) => s.fullName.toLowerCase() === clean) ||
      all.find((s) => s.name.toLowerCase() === clean) ||
      all.find((s) => s.id.toLowerCase() === clean.replace(/[/.]/g, "__")) ||
      all.find((s) => s.name.toLowerCase().includes(clean));
    if (hit) out.push(hit);
  }
  // An explicit bad ref must not silently widen the query to every repo.
  // Empty input still means "all indexed repos" for the collection view.
  return out;
}

/** Cross-repo code/path search. */
export function search(query, { repos = [], limit = 40 } = {}) {
  const tokens = tokenize(query);
  if (!tokens.length) return { hits: [], tokens, note: "empty query" };
  const specs = resolveSpecs(repos);
  const hits = [];

  for (const spec of specs) {
    for (const p of spec.tree.paths) {
      const s = scoreText(tokens, p, 3);
      if (s > 0) {
        hits.push({
          kind: "path",
          repo: spec.fullName,
          path: p,
          score: s + (/(^|\/)(src|lib|app|api|routes)\//.test(p) ? 1 : 0),
          snippet: null,
        });
      }
    }
    for (const r of spec.apiSurface) {
      const s = scoreText(tokens, `${r.method} ${r.path}`, 3);
      if (s > 0) hits.push({ kind: "endpoint", repo: spec.fullName, path: r.file, score: s + 1, snippet: `${r.method} ${r.path}` });
    }
    for (const d of spec.dependencies) {
      const s = scoreText(tokens, d.name, 2);
      if (s > 0) hits.push({ kind: "dependency", repo: spec.fullName, path: d.file, score: s, snippet: `${d.name}@${d.version}` });
    }
    const sSum = scoreText(tokens, `${spec.name} ${spec.description}`, 2);
    if (sSum > 0) hits.push({ kind: "repo", repo: spec.fullName, path: null, score: sSum + 2, snippet: spec.description });
    if (spec.readme) {
      const s = scoreText(tokens, spec.readme.excerpt, 1);
      if (s > 0) hits.push({ kind: "readme", repo: spec.fullName, path: spec.readme.path, score: s, snippet: firstMatchingLine(spec.readme.excerpt, tokens) });
    }
    for (const c of spec.commands) {
      const s = scoreText(tokens, c.command, 1.5);
      if (s > 0) hits.push({ kind: "command", repo: spec.fullName, path: c.source, score: s, snippet: c.command });
    }
    for (const v of spec.envVars) {
      const s = scoreText(tokens, v, 1.5);
      if (s > 0) hits.push({ kind: "env", repo: spec.fullName, path: null, score: s, snippet: v });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return { hits: hits.slice(0, limit), tokens, searched: specs.length };
}

function firstMatchingLine(text, tokens) {
  const lines = text.split("\n").filter((l) => l.trim());
  const hit = lines.find((l) => tokens.some((t) => l.toLowerCase().includes(t)));
  return (hit || lines[0] || "").slice(0, 220).trim();
}

const PATHY = /^[\w./\-@]+\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|json|md|yml|yaml|toml|css|html|sol|java|rb|sh)$/i;

/** Fetch one file's text for an exact answer (with allowlist + size cap). */
export async function readRepoFile(fullName, filePath, { maxBytes = 60000 } = {}) {
  const spec = store.getRepoSpec(fullName);
  if (!spec) throw new Error(`Unknown repo ${fullName}`);
  if (spec.localPath) {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const root = path.resolve(spec.localPath);
    const full = path.resolve(root, String(filePath || ""));
    if (full !== root && !full.startsWith(`${root}${path.sep}`)) throw new Error("path escapes repo");
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error(`Not found: ${fullName}/${filePath}`);
    const text = fs.readFileSync(full, "utf8");
    return { repo: spec.fullName, path: filePath, text: text.slice(0, maxBytes), truncated: text.length > maxBytes };
  }
  const text = await gh.getFileText(spec.owner, spec.name, filePath, spec.ref);
  if (text == null) throw new Error(`Not found: ${fullName}/${filePath}`);
  return { repo: spec.fullName, path: filePath, text: text.slice(0, maxBytes), truncated: text.length > maxBytes };
}

/**
 * Answer a question about one or more repos.
 * Extractive + template-driven so it works with zero API keys.
 */
export async function chat({ message, repos = [], history = [] }) {
  const intent = detectIntent(message);
  const specs = resolveSpecs(repos);
  const citations = [];
  const cite = (repo, path, note) => {
    if (!path) return;
    if (citations.some((c) => c.repo === repo && c.path === path)) return;
    citations.push({ repo, path, note });
  };
  const lines = [];
  const suggestions = [];
  const primary = specs[0];

  if (!specs.length) {
    return {
      intent,
      answer: "I don't have any repo indexed yet. Hit **Sync repos** and I'll gitreverse everything you own, then we can talk.",
      citations: [],
      suggestions: ["Sync repos", "What can you do?"],
    };
  }

  // explicit file read: "show me src/App.js"
  const filePath = String(message).match(new RegExp(PATHY.source, "i"))?.[0];
  const wantsFile = filePath && /\.(\w+)$/.test(filePath) && (intent === "files" || /show|open|read|print|look/.test(message.toLowerCase()));

  if (wantsFile && primary) {
    try {
      const file = await readRepoFile(primary.fullName, filePath);
      cite(primary.fullName, file.path, "read live from GitHub");
      return {
        intent: "file",
        answer: `\`${file.path}\` in **${primary.fullName}** (${file.text.length} chars${file.truncated ? ", truncated" : ""}):\n\n\`\`\`\n${file.text.slice(0, 6000)}\n\`\`\`` +
          (file.truncated ? `\n\n… truncated. Full file: ${primary.htmlUrl}/blob/${primary.ref}/${file.path}` : ""),
        citations,
        suggestions: [`What does ${file.path} depend on?`, "Show the API surface", "Plan an R2N build"],
      };
    } catch (err) {
      lines.push(`I couldn't read \`${filePath}\`: ${err.message}`);
    }
  }

  const multi = specs.length > 1;

  if (intent === "overview" || intent === "search") {
    if (!multi) {
      const s = primary;
      lines.push(`**${s.fullName}** — ${s.description || "no description"}`);
      lines.push("");
      lines.push(`- **Stack:** ${s.stack.labels.join(", ") || s.stack.runtime}`);
      lines.push(`- **Size:** ${s.tree.fileCount} files, ${s.tree.codeFiles} code files (~${Math.round(s.tree.codeBytes / 1024)} KB)`);
      lines.push(`- **Languages:** ${s.tree.languages.slice(0, 4).map((l) => `${l.name} ${l.percent}%`).join(", ")}`);
      lines.push(`- **Talkability:** ${s.talkability}/100`);
      if (s.entrypoints.length) {
        lines.push(`- **Entrypoints:** ${s.entrypoints.slice(0, 4).map((p) => `\`${p}\``).join(", ")}`);
        s.entrypoints.slice(0, 3).forEach((p) => cite(s.fullName, p, "entrypoint"));
      }
      if (s.tree.topDirs.length) lines.push(`- **Top dirs:** ${s.tree.topDirs.slice(0, 6).map((d) => `\`${d.dir}\` (${d.count})`).join(", ")}`);
      if (s.architecture?.flows?.length) {
        lines.push("");
        lines.push(`**How it flows:** ${s.architecture.flows.map((f) => f.name).join(" · ")}`);
      }
      if (s.risks.length) {
        lines.push("");
        lines.push(`**Watch out:** ${s.risks.slice(0, 3).map((r) => r.issue).join(" ")}`);
      }
    } else {
      lines.push(`You asked across **${specs.length}** repos: **${specs.map((s) => s.name).join(", ")}**.`);
      lines.push("");
      lines.push("| repo | files | stack | endpoints | talk |");
      lines.push("|---|---|---|---|---|");
      for (const s of specs.slice(0, 12)) {
        lines.push(`| ${s.name} | ${s.tree.fileCount} | ${(s.stack.labels[0] || s.stack.runtime)} | ${s.apiSurface.length} | ${s.talkability} |`);
      }
    }
    suggestions.push("Show the API surface", "What are the risks?", "Plan an R2N build from these");
  }

  if (intent === "files") {
    const res = search(message, { repos });
    lines.push(`**Files matching “${message}”**`);
    for (const h of res.hits.filter((h) => h.kind === "path").slice(0, 20)) {
      lines.push(`- \`${h.path}\` — ${h.repo}`);
      cite(h.repo, h.path, "path match");
    }
    if (!res.hits.length) lines.push("No path matched. Try a shorter fragment like `redux` or `config`.");
    suggestions.push("Show me the entrypoint", "Where are the env vars?");
  }

  if (intent === "api") {
    const target = primary;
    const routes = message.length > 8 ? target.apiSurface.filter((r) => scoreText(tokenize(message), `${r.method} ${r.path}`) > 0) : target.apiSurface;
    const shown = (routes.length ? routes : target.apiSurface).slice(0, 40);
    lines.push(`**API surface — ${target.fullName}** (${target.apiSurface.length} endpoints detected)`);
    if (!shown.length) {
      lines.push("No HTTP routes detected in the sampled files. That usually means it's a UI-only app, a library, or routes live deeper than the sampler reached.");
      if (target.entrypoints.length) {
        lines.push("");
        lines.push(`Entrypoints to read next: ${target.entrypoints.slice(0, 5).map((p) => `\`${p}\``).join(", ")}`);
        target.entrypoints.slice(0, 2).forEach((p) => cite(target.fullName, p, "no routes here — start at the entrypoint"));
      }
    } else {
      for (const r of shown) {
        lines.push(`- \`${r.method} ${r.path}\` — \`${r.file}\` (${r.source})`);
        cite(target.fullName, r.file, `${r.method} ${r.path}`);
      }
    }
    suggestions.push("What data does it persist?", "Plan an R2N build");
  }

  if (intent === "deps") {
    for (const s of specs.slice(0, 3)) {
      const runtime = s.dependencies.filter((d) => d.kind === "runtime");
      lines.push(`**${s.name}** — ${runtime.length} runtime deps`);
      for (const d of runtime.slice(0, 15)) lines.push(`- \`${d.name}\` ${d.version} — \`${d.file}\``);
      if (runtime.length > 15) lines.push(`- … ${runtime.length - 15} more`);
      lines.push("");
      if (s.dependencies[0]) cite(s.fullName, s.dependencies[0].file, "dependency manifest");
    }
    suggestions.push("Which deps are out of date?", "What commands run this?");
  }

  if (intent === "run") {
    const s = primary;
    lines.push(`**How to run ${s.fullName}**`);
    if (!s.commands.length) {
      lines.push(`No declared scripts found. Stack is ${s.stack.labels.join(", ") || s.stack.runtime}, so the usual suspects apply (\`npm install && npm start\` / \`pip install -r requirements.txt\`).`);
    } else {
      for (const c of s.commands.slice(0, 20)) {
        lines.push(`- \`${c.command}\` — from \`${c.source}\``);
        cite(s.fullName, c.source, "command definition");
      }
    }
    if (s.envVars.length) {
      lines.push("");
      lines.push(`**Env:** ${s.envVars.slice(0, 12).map((v) => `\`${v}\``).join(", ")}${s.envVars.length > 12 ? " …" : ""}`);
    }
    suggestions.push("What env vars are required?", "Any deployment config?");
  }

  if (intent === "env") {
    for (const s of specs.slice(0, 3)) {
      lines.push(`**${s.name}** — ${s.envVars.length} env vars`);
      if (!s.envVars.length) lines.push("- none detected");
      lines.push(s.envVars.slice(0, 25).map((v) => `\`${v}\``).join(", "));
      lines.push("");
    }
    suggestions.push("Is there an .env.example?", "What are the risks?");
  }

  if (intent === "risks") {
    for (const s of specs.slice(0, 3)) {
      lines.push(`**${s.name}** — ${s.risks.length} flags`);
      if (!s.risks.length) lines.push("- clean: readme, tests, CI and license all present");
      for (const r of s.risks) lines.push(`- \`${r.level}\` ${r.issue}`);
      lines.push("");
    }
    suggestions.push("Plan an R2N build that fixes these", "Show the API surface");
  }

  if (intent === "compare") {
    const cols = specs.slice(0, 4);
    lines.push(`**Comparing ${cols.map((s) => s.name).join(" · ")}**`);
    lines.push("");
    lines.push("| signal | " + cols.map((c) => c.name).join(" | ") + " |");
    lines.push("|---" + "|---".repeat(cols.length) + "|");
    const row = (label, fn) => lines.push(`| ${label} | ${cols.map(fn).join(" | ")} |`);
    row("runtime", (s) => s.stack.runtime);
    row("stack", (s) => s.stack.labels.slice(0, 3).join(", ") || "—");
    row("files", (s) => s.tree.fileCount);
    row("deps", (s) => s.dependencies.length);
    row("endpoints", (s) => s.apiSurface.length);
    row("talkability", (s) => `${s.talkability}/100`);
    row("last push", (s) => (s.pushedAt || "").slice(0, 10));
    suggestions.push("Which should I build from?", "Plan an R2N build");
  }

  if (intent === "plan") {
    lines.push(`**R2N building blocks available** from ${specs.length} repo(s):`);
    const ui = specs.filter((s) => /React|Vue|Svelte|Next/.test(s.stack.labels.join(" ")));
    const api = specs.filter((s) => s.apiSurface.length);
    const agents = specs.filter((s) => /MCP|agent|ai/i.test(`${s.name} ${s.description} ${s.topics.join(" ")}`));
    lines.push(`- **UI sources:** ${ui.map((s) => s.name).slice(0, 6).join(", ") || "none detected"}`);
    lines.push(`- **API sources:** ${api.map((s) => `${s.name} (${s.apiSurface.length})`).slice(0, 6).join(", ") || "none detected"}`);
    lines.push(`- **Agent/tooling sources:** ${agents.map((s) => s.name).slice(0, 6).join(", ") || "none detected"}`);
    lines.push("");
    lines.push("Open **Build → R2N** and I'll turn that into a phased plan + a downloadable starter pack.");
    suggestions.push("Generate the build plan", "Which repos are UI-ready?");
  }

  if (!lines.length) {
    const res = search(message, { repos });
    lines.push(`**Best matches for “${message}”**`);
    for (const h of res.hits.slice(0, 12)) {
      lines.push(`- \`${h.kind}\` ${h.snippet || h.path} — ${h.repo}${h.path ? ` · \`${h.path}\`` : ""}`);
      cite(h.repo, h.path, h.kind);
    }
    if (!res.hits.length) lines.push("Nothing matched. Try a different word, or ask for an overview.");
  }

  return {
    intent,
    answer: lines.join("\n").trim(),
    citations,
    repos: specs.map((s) => s.fullName),
    suggestions,
    grounded: true,
    model: "gir-local-extractive",
  };
}

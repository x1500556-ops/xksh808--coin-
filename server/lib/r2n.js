// r2n — Repo → Next. Turns gitreverse specs into a build plan and a real
// downloadable starter pack (app scaffold + provenance + MCP wiring + optional
// ERC-721 mint metadata).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import * as store from "./store.js";
import { resolveSpecs } from "./retrieval.js";
import { zipFiles } from "./zip.js";

const PLANS = new Map();

export const BUILD_KINDS = ["website", "editor", "phone", "game", "poster", "video", "chatbot", "shop"];

const KIND_GOALS = {
  website: "Build a polished website from my repos, with one plain-language button and no sign-in.",
  editor: "Build a local-first editor that reuses my repo modules and keeps every draft under my approval.",
  phone: "Build a phone-friendly app shell with touch interactions and an always-visible status layer.",
  game: "Build a small playable game prototype with a clear restart and no external services.",
  poster: "Build a shareable poster or social card from my repo identity and provenance.",
  video: "Build a video/storyboard template with scene cards and a downloadable plan.",
  chatbot: "Build a grounded chatbot that answers from my repos with citations.",
  shop: "Build a no-sign-in shop shell with product cards and an explicit checkout draft.",
};

function normalizeKind(kind) {
  const clean = String(kind || "website").toLowerCase();
  return BUILD_KINDS.includes(clean) ? clean : "website";
}

function id(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
}

function hash(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 16);
}

const ROLE_RULES = [
  { role: "UI shell", test: (s) => /React|Vue|Svelte|Next|Nuxt|Astro/.test(s.stack.labels.join(" ")) },
  { role: "API / backend", test: (s) => s.apiSurface.length > 0 },
  { role: "Agent / tooling", test: (s) => /mcp|agent|llm|ai|claude|copilot|skill/i.test(`${s.name} ${s.description} ${s.topics.join(" ")}`) },
  { role: "On-chain / web3", test: (s) => /Web3|Solidity/.test(s.stack.labels.join(" ")) },
  { role: "Infra / ops", test: (s) => /Docker|Terraform|GitHub Actions/.test(s.stack.labels.join(" ")) },
  { role: "Knowledge / docs", test: (s) => /Markdown/.test(s.tree.languages.map((l) => l.name).join(" ")) && s.tree.codeFiles < 20 },
  { role: "Library", test: (s) => s.tree.codeFiles > 10 },
];

export function classify(spec) {
  for (const rule of ROLE_RULES) if (rule.test(spec)) return rule.role;
  return "Reference";
}

export function plan({ repoRefs = [], goal = null, mode = "both", name = null, kind = "website", baseUrl = null } = {}) {
  const specs = resolveSpecs(repoRefs);
  if (!specs.length) throw new Error("No indexed repos matched. Sync first, then pick repos.");
  const finalKind = normalizeKind(kind);
  const finalGoal = String(goal || "").trim() || KIND_GOALS[finalKind];
  mode = ["app", "nft", "both"].includes(mode) ? mode : "both";

  const repos = specs.map((s) => ({
    fullName: s.fullName,
    name: s.name,
    role: classify(s),
    stack: s.stack,
    files: s.tree.fileCount,
    codeFiles: s.tree.codeFiles,
    endpoints: s.apiSurface.length,
    dependencies: s.dependencies.length,
    talkability: s.talkability,
    license: s.license,
    fork: s.fork,
    private: s.private,
    pushedAt: s.pushedAt,
    htmlUrl: s.htmlUrl,
    specHash: hash({ id: s.id, ref: s.ref, indexedAt: s.indexedAt }),
  }));

  const uiRepos = repos.filter((r) => r.role === "UI shell");
  const apiRepos = repos.filter((r) => r.role === "API / backend");
  const agentRepos = repos.filter((r) => r.role === "Agent / tooling");
  const chainRepos = repos.filter((r) => r.role === "On-chain / web3");
  const primary = uiRepos[0] || apiRepos[0] || repos[0];
  const buildName = name || `${primary?.name || "r2n"}-${finalKind}`;

  const reuse = [];
  for (const s of specs.slice(0, 8)) {
    for (const p of s.tree.paths.filter((p) => /^(src|app|lib|components|pages|public|config)\//.test(p) && !/(test|spec|\.map$)/.test(p)).slice(0, 3)) {
      reuse.push({ repo: s.fullName, path: p, why: "lift as-is, then rename exports" });
    }
    for (const r of s.apiSurface.slice(0, 2)) {
      reuse.push({ repo: s.fullName, path: r.file, why: `reuse \`${r.method} ${r.path}\` handler` });
    }
  }

  const envUnion = [...new Set(specs.flatMap((s) => s.envVars))].slice(0, 30);
  const integrations = [
    ...(apiRepos.length
      ? [{ kind: "http", detail: `${apiRepos.length} API source(s) — ${apiRepos.map((r) => `${r.name} (${r.endpoints} routes)`).join(", ")}`, next: "proxy through one gateway so the UI has a single origin" }]
      : []),
    ...(channelNote(agentRepos)),
    ...(envUnion.length ? [{ kind: "env", detail: `${envUnion.length} env vars across sources`, next: `create .env.example with: ${envUnion.slice(0, 8).join(", ")}` }] : []),
    ...(chainRepos.length ? [{ kind: "chain", detail: `on-chain surface from ${chainRepos.map((r) => r.name).join(", ")}`, next: "keep contract address in config, never inline" }] : []),
  ];

  const phases = [
    {
      id: "discover",
      name: "Discover",
      intent: "Know exactly what each repo is before copying anything.",
      estHours: 1,
      steps: repos.map((r) => ({
        title: `gitreverse ${r.name} → ${r.role}`,
        detail: `${r.codeFiles} code files, ${r.dependencies} deps, ${r.endpoints} endpoints, talkability ${r.talkability}/100.`,
        repo: r.fullName,
        evidence: [`${r.fullName} spec ${r.specHash}`],
      })),
      outputs: ["repo specs", "role map"],
    },
    {
      id: "compose",
      name: "Compose",
      intent: "Assemble the shell + modules from the strongest sources.",
      estHours: 6,
      steps: [
        { title: `Scaffold \`${buildName}\` as a ${finalKind}`, detail: `Start from ${primary?.name || "scratch"} (${primary?.stack.labels.join(", ") || primary?.stack.runtime}) — it has the most complete shell. ${KIND_GOALS[finalKind]}` },
        ...(uiRepos.length > 1 ? [{ title: "Pick one UI, split the rest into components", detail: `Candidates: ${uiRepos.map((r) => r.name).join(", ")}. Two UIs = two design systems; choose one.` }] : []),
        { title: "Lift reusable modules", detail: `${reuse.length} candidate files identified (see Reuse list). Copy, then rename exports to the new namespace.` },
        { title: "Normalise config", detail: `One config module owns env + contract address + endpoints. Sources disagree today.` },
      ],
      outputs: ["app skeleton", "module map"],
    },
    {
      id: "wire",
      name: "Wire",
      intent: "Make the pieces actually talk: UI ↔ API ↔ agents ↔ chain.",
      estHours: 5,
      steps: [
        ...(apiRepos.length ? [{ title: "Single-origin API gateway", detail: `Proxy ${apiRepos.map((r) => r.name).join(", ")} behind /api so the browser never calls localhost or a second host.` }] : [{ title: "Define the API the UI needs", detail: "No API repo in this set yet — stub typed functions in src/lib/api.js first." }]),
        ...(agentRepos.length ? [{ title: "Register GIRMCP for the new repo", detail: "Point the agent at /mcp?repo=<new repo> so it can read the build while it works." }] : []),
        { title: "Env + secrets", detail: envUnion.length ? `Wire ${envUnion.slice(0, 10).join(", ")}${envUnion.length > 10 ? " …" : ""} through .env.example.` : "Confirm no secrets are inlined; add .env.example anyway." },
        ...(chainRepos.length ? [{ title: "Chain config", detail: "Contract address + network id read from config, not hardcoded in components." }] : []),
      ],
      outputs: ["working local run", "env template"],
    },
    {
      id: "ship",
      name: "Ship",
      intent: "Actually runnable, deployable, demonstrable.",
      estHours: 4,
      steps: [
        { title: "Build + smoke test", detail: "npm ci && npm run build, then serve the build artifact and click every route once." },
        { title: "Deploy target", detail: "Static shell on any CDN + one Node process for /api + /mcp. No external services required." },
        { title: "Write the run README", detail: "Three commands to run, one table of env vars, one known-issues list." },
      ],
      outputs: ["deployed URL", "README"],
    },
  ];

  if (mode === "nft" || mode === "both") {
    phases.push({
      id: "mint",
      name: "Mint",
      intent: "Turn the repo itself into mintable provenance.",
      estHours: 2,
      steps: chainRepos.length
        ? [
            { title: "Point the minting dapp at the contract", detail: "Update public/config/config.json in the R2N shell (CONTRACT_ADDRESS, NETWORK, NFT_NAME, WEI_COST, MAX_SUPPLY)." },
            { title: "Generate ERC-721 metadata", detail: `One token per repo with provenance attributes (runtime, files, talkability, license, commit era). ${repos.length} token(s) ready.` },
            { title: "Pin + verify", detail: "Upload metadata/token JSON to IPFS, set baseURI, verify the contract on Polygonscan." },
          ]
        : [
            { title: "Deploy a minimal ERC-721", detail: "No on-chain repo in this set — use the minting dapp already in this checkout (public/config) and a standard ERC-721." },
            { title: "Generate metadata", detail: `${repos.length} token(s) with repo provenance attributes, ready for IPFS.` },
            { title: "Wire mint button", detail: "Replace CONTRACT_ADDRESS in public/config/config.json and the dapp mints the pack." },
          ],
      outputs: ["nft/metadata/*.json", "mint.config.json"],
    });
  }

  const risks = [];
  for (const s of specs) for (const r of s.risks) risks.push({ repo: s.fullName, ...r });
  const dedupedRisks = [];
  for (const r of risks) if (!dedupedRisks.some((x) => x.issue === r.issue)) dedupedRisks.push(r);

  const totalHours = phases.reduce((n, p) => n + p.estHours, 0);
  const sizeBand = totalHours <= 8 ? "S" : totalHours <= 16 ? "M" : totalHours <= 30 ? "L" : "XL";

  const serverUrl = (baseUrl || process.env.R2N_PUBLIC_URL || `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, "");
  const result = {
    id: id("plan"),
    createdAt: new Date().toISOString(),
    name: buildName,
    goal: finalGoal,
    kind: finalKind,
    mode,
    serverUrl,
    repos,
    roles: groupRoles(repos),
    phases,
    reuse: reuse.slice(0, 40),
    integrations,
    envVars: envUnion,
    risks: dedupedRisks.slice(0, 20),
    estimate: { totalHours, sizeBand, confidence: specs.length >= 3 ? "medium" : "low", repos: specs.length },
    mcp: {
      endpoint: `${serverUrl}/mcp`,
      perRepo: repos.map((r) => ({ repo: r.fullName, url: `${serverUrl}/mcp?repo=${encodeURIComponent(r.fullName)}` })),
      hosted: repos.filter((r) => r.private === false).map((r) => `https://gitmcp.io/${r.fullName}`),
    },
  };
  result.planHash = hash(result);
  PLANS.set(result.id, result);
  store.writeJson(path.join(store.DATA_DIR, "plans", `${result.id}.json`), result);
  return result;
}

function channelNote(agentRepos) {
  if (!agentRepos.length) return [];
  return [{ kind: "mcp", detail: `agent sources: ${agentRepos.map((r) => r.name).join(", ")}`, next: "expose GIRMCP tools so the builder can read its own sources" }];
}

function groupRoles(repos) {
  const out = {};
  for (const r of repos) (out[r.role] ||= []).push(r.name);
  return out;
}

export function getPlan(planId) {
  if (PLANS.has(planId)) return PLANS.get(planId);
  const disk = store.readJson(path.join(store.DATA_DIR, "plans", `${planId}.json`));
  if (disk) PLANS.set(disk.id, disk);
  return disk;
}

export function nftMetadata(spec, { baseUrl = null } = {}) {
  const base = (baseUrl || process.env.R2N_PUBLIC_URL || `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, "");
  const attributes = [
    { trait_type: "Runtime", value: spec.stack.runtime },
    { trait_type: "Primary stack", value: spec.stack.labels[0] || spec.stack.runtime },
    { trait_type: "Files", display_type: "number", value: spec.tree.fileCount },
    { trait_type: "Code files", display_type: "number", value: spec.tree.codeFiles },
    { trait_type: "Dependencies", display_type: "number", value: spec.dependencies.length },
    { trait_type: "Endpoints", display_type: "number", value: spec.apiSurface.length },
    { trait_type: "Talkability", display_type: "number", value: spec.talkability },
    { trait_type: "License", value: spec.license || "unlicensed" },
    { trait_type: "Provenance", value: spec.fork ? "fork" : "original" },
    { trait_type: "Era", value: (spec.pushedAt || "").slice(0, 7) || "unknown" },
  ];
  return {
    name: `R2N · ${spec.name}`,
    description: `${spec.summary} Reverse-engineered into a portable, mintable spec by GIRMCP/gitreverse.`,
    image: `${base}/api/repo/${encodeURIComponent(spec.owner)}/${encodeURIComponent(spec.name)}/card.svg`,
    external_url: spec.htmlUrl || base,
    attributes,
    provenance: {
      repo: spec.htmlUrl || spec.fullName,
      ref: spec.ref,
      indexedAt: spec.indexedAt,
      specVersion: spec.specVersion,
      specHash: hash({ id: spec.id, ref: spec.ref, indexedAt: spec.indexedAt }),
      generatedBy: "girmcp/gitreverse",
    },
  };
}

export function mintConfig(specs, { name = "R2N Collection", symbol = "R2N" } = {}) {
  return {
    _comment: "Draft template for this checkout's minting dapp. Zero address and zero cost: review and approve before any real mint; GIRMCP sends no transaction.",
    CONTRACT_ADDRESS: "0x0000000000000000000000000000000000000000",
    SCAN_LINK: "https://polygonscan.com/token/0x0000000000000000000000000000000000000000",
    NETWORK: { NAME: "Polygon", SYMBOL: "Matic", ID: 137 },
    NFT_NAME: name,
    SYMBOL: symbol,
    MAX_SUPPLY: specs.length,
    WEI_COST: 0,
    DISPLAY_COST: 0,
    GAS_LIMIT: 285000,
    MARKETPLACE: "OpenSea",
    MARKETPLACE_LINK: "",
    SHOW_BACKGROUND: true,
    R2N_PROVENANCE: specs.map((s) => ({ repo: s.fullName, ref: s.ref, specHash: hash({ id: s.id, ref: s.ref, indexedAt: s.indexedAt }) })),
  };
}

export function buildPack({ planId, plan: inlinePlan = null, mode = null }) {
  const p = planId ? getPlan(planId) : inlinePlan;
  if (!p) throw new Error("Unknown plan — generate a plan first.");
  const finalMode = ["app", "nft", "both"].includes(mode) ? mode : p.mode || "both";
  const finalKind = normalizeKind(p.kind);
  const specs = p.repos.map((r) => store.getRepoSpec(r.fullName)).filter(Boolean);
  const packId = id("pack");
  const dir = path.join(store.BUILD_DIR, packId);
  fs.mkdirSync(dir, { recursive: true });
  const entries = [];
  const add = (name, data) => entries.push({ name, data });

  const manifest = {
    pack: packId,
    planId: p.id,
    planHash: p.planHash,
    name: p.name,
    goal: p.goal,
    kind: finalKind,
    mode: finalMode,
    status: "draft",
    approval: { required: true, approved: false, published: false },
    createdAt: new Date().toISOString(),
    sources: p.repos,
    envVars: p.envVars,
    phases: p.phases.map((ph) => ({ id: ph.id, name: ph.name, estHours: ph.estHours, steps: ph.steps.length })),
    mcp: p.mcp,
  };
  add("r2n.manifest.json", JSON.stringify(manifest, null, 2));
  add("provenance.json", JSON.stringify({
    generatedBy: "girmcp/gitreverse/r2n",
    generatedAt: manifest.createdAt,
    planHash: p.planHash,
    sources: specs.map((s) => ({
      repo: s.fullName,
      url: s.htmlUrl,
      ref: s.ref,
      license: s.license,
      fork: s.fork,
      pushedAt: s.pushedAt,
      specVersion: s.specVersion,
      indexedAt: s.indexedAt,
      talkability: s.talkability,
    })),
    note: "Forked sources keep their upstream license. MIT/Apache notice must travel with any lifted code.",
  }, null, 2));

  add("BUILD_PLAN.md", renderPlanMarkdown(p));
  add("AGENTS.md", renderAgentsMarkdown(p, specs));
  add("README.md", renderPackReadme(p, manifest));

  // --- app scaffold (always: it is the thing you can actually run) ---
  add("app/index.html", appHtml(p));
  add("app/styles.css", appCss());
  add("app/app.js", appJs(p));

  // --- MCP wiring ---
  add("mcp/mcp.json", JSON.stringify({
    _comment: "Point Claude Desktop / Cursor / VS Code / any MCP client at these endpoints to talk to the source repos.",
    mcpServers: {
      girmcp: { type: "http", url: `${p.serverUrl}/mcp` },
      ...Object.fromEntries(p.repos.slice(0, 20).map((r) => [
        `girmcp-${r.name}`.slice(0, 60),
        { type: "http", url: `${p.serverUrl}/mcp?repo=${encodeURIComponent(r.fullName)}` },
      ])),
    },
  }, null, 2));

  if (finalMode === "nft" || finalMode === "both") {
    specs.forEach((s) => add(`nft/metadata/${s.id}.json`, JSON.stringify(nftMetadata(s, { baseUrl: p.serverUrl }), null, 2)));
    add("nft/mint.config.json", JSON.stringify(mintConfig(specs, { name: p.name }), null, 2));
    add("nft/README.md", renderMintReadme(specs));
  }

  for (const e of entries) {
    const full = path.join(dir, e.name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, e.data);
  }
  const zip = zipFiles(entries);
  fs.writeFileSync(path.join(store.BUILD_DIR, `${packId}.zip`), zip);

  return {
    packId,
    name: p.name,
    planId: p.id,
    kind: finalKind,
    mode: finalMode,
    status: "draft",
    approvalRequired: true,
    files: entries.map((e) => ({ name: e.name, bytes: Buffer.byteLength(String(e.data)) })),
    totalBytes: zip.length,
    downloadUrl: `/api/r2n/pack/${packId}.zip`,
    previewUrl: `/api/r2n/pack/${packId}/file/app/index.html`,
  };
}

function cleanPackId(packId) {
  const raw = String(packId || "");
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  return clean && clean === raw ? clean : null;
}

export function packZipPath(packId) {
  const clean = cleanPackId(packId);
  if (!clean) return null;
  const p = path.join(store.BUILD_DIR, `${clean}.zip`);
  return fs.existsSync(p) && fs.statSync(p).isFile() ? p : null;
}

export function packFile(packId, file) {
  const clean = cleanPackId(packId);
  if (!clean) return null;
  const dir = path.resolve(store.BUILD_DIR, clean);
  const full = path.resolve(dir, String(file || ""));
  if (full !== dir && !full.startsWith(`${dir}${path.sep}`)) return null;
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return fs.readFileSync(full, "utf8");
}

/**
 * Record a human approval for a local draft. This deliberately does not push,
 * publish, mint, or send a wallet transaction. Publishing remains a separate
 * manual step after the approved pack has been reviewed.
 */
export function approvePack(packId, { approved = false } = {}) {
  const clean = cleanPackId(packId);
  if (!clean || !packZipPath(clean)) throw new Error("Unknown draft pack");
  if (approved !== true) throw new Error("Explicit approval is required");
  const manifest = store.readJson(path.join(store.BUILD_DIR, clean, "r2n.manifest.json"), {});
  const record = {
    packId: clean,
    planId: manifest.planId || null,
    planHash: manifest.planHash || null,
    approved: true,
    approvedAt: new Date().toISOString(),
    status: "approved-local-draft",
    published: false,
    note: "Approval recorded locally only. No push, publish, mint, or wallet transaction was performed.",
  };
  store.writeJson(path.join(store.DATA_DIR, "approvals", `${clean}.json`), record);
  return record;
}

/* ------------------------------ renderers ------------------------------ */

function renderPlanMarkdown(p) {
  const out = [];
  out.push(`# ${p.name} — R2N build plan`);
  out.push("");
  out.push(`**Goal:** ${p.goal}  `);
  out.push(`**Kind:** ${p.kind || "website"} · **Mode:** ${p.mode} · **Sources:** ${p.repos.length} · **Estimate:** ${p.estimate.totalHours}h (${p.estimate.sizeBand})  `);
  out.push(`**Plan hash:** \`${p.planHash}\``);
  out.push("");
  out.push("## Sources");
  out.push("");
  out.push("| repo | role | stack | files | endpoints | talkability |");
  out.push("|---|---|---|---|---|---|");
  for (const r of p.repos) out.push(`| [${r.name}](${r.htmlUrl || "#"}) | ${r.role} | ${r.stack?.labels?.slice(0, 2).join(", ") || r.stack?.runtime || "—"} | ${r.files} | ${r.endpoints} | ${r.talkability} |`);
  out.push("");
  for (const phase of p.phases) {
    out.push(`## ${phase.name} · ${phase.estHours}h`);
    out.push(`_${phase.intent}_`);
    out.push("");
    phase.steps.forEach((s, i) => {
      out.push(`${i + 1}. **${s.title}** — ${s.detail}`);
    });
    out.push("");
    out.push(`Outputs: ${phase.outputs.map((o) => `\`${o}\``).join(" · ")}`);
    out.push("");
  }
  out.push("## Reuse list");
  out.push("");
  for (const r of p.reuse) out.push(`- \`${r.path}\` — ${r.repo} (${r.why})`);
  out.push("");
  out.push("## Integrations");
  out.push("");
  for (const i of p.integrations) out.push(`- **${i.kind}** — ${i.detail} → ${i.next}`);
  out.push("");
  out.push("## Risks");
  out.push("");
  for (const r of p.risks) out.push(`- \`${r.level}\` ${r.repo}: ${r.issue}`);
  out.push("");
  out.push("## Talk to the sources");
  out.push("");
  out.push(`MCP endpoint: \`${p.mcp.endpoint}\``);
  out.push("");
  for (const r of p.mcp.perRepo.slice(0, 20)) out.push(`- \`${r.repo}\` → \`${r.url}\``);
  return out.join("\n");
}

function renderAgentsMarkdown(p, specs) {
  return [
    `# AGENTS.md — how an agent should work in this pack`,
    "",
    `This pack was generated by GIRMCP/gitreverse from ${specs.length} repo(s). You (the agent) can keep reading the source repos live over MCP instead of guessing.`,
    "",
    "## Available MCP tools",
    "",
    "| tool | what it gives you |",
    "|---|---|",
    "| `list_repos` | every indexed repo + talkability score |",
    "| `repo_overview` | stack, entrypoints, top dirs, risks for one repo |",
    "| `gitreverse` | the full reverse-engineered spec (API surface, deps, env, commands) |",
    "| `search_code` | path/endpoint/dependency search across all repos |",
    "| `read_file` | exact file contents from any source repo |",
    "| `r2n_plan` | regenerate this plan with different repos/goals |",
    "| `r2n_build` | regenerate the draft starter pack |",
    "| `r2n_approve` | record explicit local approval only — never publish or mint |",
    "| `nft_metadata` | ERC-721 metadata for a repo |",
    "",
    "Endpoint: `" + p.mcp.endpoint + "`",
    "",
    "## Ground rules",
    "",
    "1. Read before you write: call `repo_overview` then `read_file` for anything you touch.",
    "2. Never copy a file wholesale if `provenance.json` marks the source as a fork — carry the upstream license.",
    "3. Keep the config module as the only place env vars and addresses live.",
    "4. Every step you complete should map to a phase in `BUILD_PLAN.md`.",
    "5. Keep packs as drafts until the user explicitly approves. Never push, publish, mint, or sign a wallet transaction on the user's behalf.",
    "",
    "## Next step",
    "",
    p.phases[0]?.steps?.[0]?.title || "Run the plan.",
  ].join("\n");
}

function renderPackReadme(p, manifest) {
  return [
    `# ${p.name}`,
    "",
    `Repo → Next build pack. ${p.goal}`,
    "",
    `- **Sources:** ${p.repos.map((r) => r.name).join(", ")}`,
    `- **Kind:** ${manifest.kind || "website"} · **Mode:** ${manifest.mode} · **Estimate:** ${p.estimate.totalHours}h`,
    `- **Status:** DRAFT — approval required before any manual publish`,
    `- **Generated:** ${manifest.createdAt}`,
    "",
    "## Run the shell",
    "",
    "```sh",
    "cd app && python3 -m http.server 5173",
    "# open http://localhost:5173",
    "```",
    "",
    "## What's inside",
    "",
    "```",
    "BUILD_PLAN.md        phased plan with evidence from the source repos",
    "AGENTS.md            instructions for an AI agent working in this pack",
    "provenance.json      every source repo + ref + license + spec hash",
    "r2n.manifest.json    machine-readable manifest",
    "app/                 runnable shell (vanilla, zero build step)",
    "mcp/mcp.json         MCP client config to talk to the source repos",
    ...(manifest.mode !== "app" ? ["nft/metadata/*.json  ERC-721 metadata per source repo", "nft/mint.config.json drop-in for public/config/config.json", "nft/README.md        mint + verify steps"] : []),
    "```",
    "",
    "## Talk to the sources",
    "",
    "```json",
    JSON.stringify({ mcpServers: { girmcp: { type: "http", url: `${p.serverUrl}/mcp` } } }, null, 2),
    "```",
  ].join("\n");
}

function renderMintReadme(specs) {
  return [
    "# Mint",
    "",
    `One token per source repo (${specs.length}). Each token carries the repo's reverse-engineered provenance as attributes.`,
    "",
    "> These files are a mint-ready draft, not a minted NFT. The contract address is zero and no wallet transaction is sent by GIRMCP. Review and approve before using a real contract.",
    "",
    "## Steps",
    "",
    "1. Upload `nft/metadata/*.json` to IPFS (or any static host).",
    "2. Set `baseURI` on your ERC-721 to that folder.",
    "3. Copy `nft/mint.config.json` over `public/config/config.json` in the minting dapp and fill in `CONTRACT_ADDRESS`.",
    "4. Mint one token to verify metadata resolves, then open the rest.",
    "",
    "## Provenance fields",
    "",
    "- `Runtime`, `Primary stack`, `Files`, `Code files`, `Dependencies`, `Endpoints`, `Talkability`, `License`, `Provenance`, `Era`",
    "- The `provenance` block records repo URL, git ref and the gitreverse spec hash — that hash is what makes the token auditable.",
  ].join("\n");
}

/* ------------------------------ app scaffold ------------------------------ */

function appHtml(p) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(p.name)}</title>
<link rel="stylesheet" href="./styles.css" />
</head>
<body>
<main>
  <header>
    <p class="eyebrow">R2N build · ${p.repos.length} source repos</p>
    <h1>${escapeHtml(p.name)}</h1>
    <p class="lede">${escapeHtml(p.goal)}</p>
  </header>
  <section id="phases" class="grid"></section>
  <section id="sources" class="grid"></section>
</main>
<script src="./app.js"></script>
</body>
</html>`;
}

function appCss() {
  return `:root{--bg:#08090c;--fg:#e9ecf1;--muted:#8b93a7;--line:#1c2030;--accent:#b6ff3c}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:56px 24px 96px}
.eyebrow{font:12px/1.4 ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--accent);margin:0 0 12px}
h1{font-size:clamp(32px,6vw,56px);letter-spacing:-.03em;margin:0 0 12px}
.lede{color:var(--muted);max-width:60ch;margin:0 0 40px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;margin-bottom:40px}
.card{border:1px solid var(--line);border-radius:14px;padding:18px;background:linear-gradient(180deg,#0d1018,#0a0c12)}
.card h3{margin:0 0 8px;font-size:15px}
.card p{margin:0;color:var(--muted);font-size:13px}
.card code{color:var(--accent);font-size:12px}
`;
}

function appJs(p) {
  const plan = {
    name: p.name,
    goal: p.goal,
    kind: p.kind || "website",
    status: "draft",
    phases: p.phases.map((ph) => ({ name: ph.name, intent: ph.intent, hours: ph.estHours, steps: ph.steps.map((s) => s.title) })),
    repos: p.repos.map((r) => ({ name: r.name, role: r.role, files: r.files, talk: r.talkability, url: r.htmlUrl })),
  };
  // Keep user-authored plan text from terminating the generated script tag.
  const planJson = JSON.stringify(plan, null, 2).replace(/</g, "\\u003c");
  return `// Generated by GIRMCP/r2n — this is a live shell, edit freely.
const PLAN = ${planJson};

const el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const kid of kids) node.append(kid?.nodeType ? kid : document.createTextNode(String(kid)));
  return node;
};

const phases = document.querySelector("#phases");
for (const phase of PLAN.phases) {
  phases.append(el("div", { class: "card" },
    el("h3", {}, phase.name + " · " + phase.hours + "h"),
    el("p", {}, phase.intent),
    el("ul", {}, ...phase.steps.map((s) => el("li", {}, s))),
  ));
}

const sources = document.querySelector("#sources");
for (const repo of PLAN.repos) {
  sources.append(el("div", { class: "card" },
    el("h3", {}, repo.name),
    el("p", {}, repo.role + " · " + repo.files + " files · talk " + repo.talk),
  ));
}
`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

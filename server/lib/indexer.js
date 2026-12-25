// indexer — turns GitHub repos into gitreverse specs and keeps them fresh.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as gh from "./github.js";
import * as store from "./store.js";
import {
  buildTreeSummary,
  pickFilesToRead,
  extractDeps,
  extractCommands,
  extractEnvVars,
  extractApiSurface,
  detectStack,
  assessRisks,
  talkabilityScore,
  summarize,
  isCode,
} from "./gitreverse.js";
import { pool } from "./net.js";

export const SPEC_VERSION = "1.1.0";

const jobs = new Map();
let activeJob = null;

export function getJob(id) {
  return jobs.get(id) || null;
}
export function activeJobInfo() {
  return activeJob ? jobs.get(activeJob) : null;
}

function newJob(kind, total) {
  const id = `${kind}-${Date.now().toString(36)}`;
  const job = {
    id,
    kind,
    status: "running",
    total,
    done: 0,
    failed: 0,
    current: null,
    errors: [],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    events: [],
  };
  jobs.set(id, job);
  activeJob = id;
  return job;
}

function note(job, message) {
  job.current = message;
  job.events.push({ at: Date.now(), message });
  if (job.events.length > 80) job.events.shift();
}

function finish(job) {
  job.status = job.failed && job.failed === job.total ? "failed" : "done";
  job.finishedAt = new Date().toISOString();
  job.current = null;
  if (activeJob === job.id) activeJob = null;
  store.setState({ lastSync: job.finishedAt, syncCount: (store.state().syncCount || 0) + 1, lastJob: job.id });
}

/** Build one reverse spec from a GitHub repo (meta + tree + sampled files). */
export async function indexRepo(meta, { deep = true, sample = 14 } = {}) {
  const treeRes = await gh.getTree(meta.owner, meta.name, meta.defaultBranch);
  if (!treeRes) throw new Error(`No tree for ${meta.fullName}`);
  const tree = buildTreeSummary(treeRes.tree.tree, treeRes.tree);

  const picks = deep ? pickFilesToRead(tree, { maxFiles: sample }) : [];
  const files = [];
  for (const pick of picks) {
    try {
      const text = await gh.getFileText(meta.owner, meta.name, pick.path, treeRes.ref);
      if (text != null) files.push({ path: pick.path, text: text.slice(0, 40_000) });
    } catch {
      /* skip unreadable file, spec degrades gracefully */
    }
  }

  const deps = extractDeps(files);
  const commands = extractCommands(files);
  const envVars = extractEnvVars(files);
  const apiSurface = extractApiSurface(files);
  const stack = detectStack(tree, deps, files, meta);
  const risks = assessRisks(tree, deps, files, meta);
  const entrypoints = tree.paths
    .filter((p) => /(^|\/)(index|main|app|server|cli|manage|wsgi|asgi)\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|rb|java)$/.test(p))
    .filter((p) => !/(^|\/)(node_modules|dist|build|vendor)\//.test(p))
    .slice(0, 10);

  const readmeFile = files.find((f) => /^readme\.(md|mdx|txt|rst)$/i.test(f.path));
  const spec = {
    id: store.slug(meta.owner, meta.name),
    specVersion: SPEC_VERSION,
    indexedAt: new Date().toISOString(),
    ref: treeRes.ref,
    owner: meta.owner,
    name: meta.name,
    fullName: meta.fullName,
    description: meta.description,
    private: meta.private,
    fork: meta.fork,
    archived: meta.archived,
    stars: meta.stars,
    license: meta.license,
    topics: meta.topics,
    homepage: meta.homepage,
    htmlUrl: meta.htmlUrl,
    defaultBranch: meta.defaultBranch,
    pushedAt: meta.pushedAt,
    sizeKb: meta.sizeKb,
    tree,
    readme: readmeFile ? { path: readmeFile.path, excerpt: readmeFile.text.slice(0, 4000) } : null,
    filesRead: files.map((f) => ({ path: f.path, bytes: f.text.length })),
    codeSample: deep ? buildCodeSample(tree, files) : [],
    dependencies: deps,
    commands,
    envVars,
    apiSurface,
    stack,
    entrypoints,
    risks,
  };
  spec.talkability = talkabilityScore(tree, files, deps, apiSurface, risks);
  spec.summary = summarize(spec);
  spec.architecture = describeArchitecture(spec);
  return spec;
}

function buildCodeSample(tree, files) {
  return files
    .filter((f) => isCode(f.path) && f.text)
    .slice(0, 6)
    .map((f) => ({ path: f.path, chars: f.text.length, head: f.text.slice(0, 240) }));
}

function describeArchitecture(spec) {
  const layers = [];
  const dirs = new Set(spec.tree.topDirs.map((d) => d.dir));
  const add = (layer, dirsWanted, why) => {
    const found = dirsWanted.filter((d) => dirs.has(d));
    if (found.length) layers.push({ layer, dirs: found, why });
  };
  add("entry", ["src", "cmd", "bin", "app", "server"], "where execution starts");
  add("ui", ["pages", "components", "views", "public", "static", "src"], "rendered surface");
  add("api", ["api", "routes", "controllers", "handlers", "endpoints"], "request handling");
  add("data", ["db", "models", "migrations", "prisma", "schema", "storage"], "persistence");
  add("infra", ["deploy", "k8s", "terraform", "docker", ".github", "scripts"], "delivery + ops");
  add("docs", ["docs", "design", "licenses", "assets"], "documentation and assets");
  const flows = [];
  if (spec.apiSurface.length) flows.push({ name: "HTTP request → route → handler", evidence: spec.apiSurface.slice(0, 3).map((r) => `${r.method} ${r.path} (${r.file})`) });
  if (spec.dependencies.some((d) => d.name === "react" || d.name === "vue")) flows.push({ name: "browser bundle → components → wallet/API calls", evidence: spec.tree.topDirs.slice(0, 3).map((d) => d.dir) });
  if (spec.commands.length) flows.push({ name: "command → script → runtime", evidence: spec.commands.slice(0, 3).map((c) => c.command) });
  return { layers, flows, depth: maxDepth(spec.tree.paths) };
}

function maxDepth(paths) {
  let depth = 0;
  for (const p of paths) depth = Math.max(depth, p.split("/").length - 1);
  return depth;
}

/** Index a repo that lives on disk (e.g. this checkout) — no auth, no network. */
export function indexLocalRepo(dir, { owner = "local", name = path.basename(dir) } = {}) {
  let filePaths = [];
  try {
    filePaths = execFileSync("git", ["-C", dir, "ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
  } catch {
    filePaths = [];
  }
  if (!filePaths.length) filePaths = walk(dir).map((p) => path.relative(dir, p));

  const entries = filePaths.map((p) => {
    let size = 0;
    try {
      size = fs.statSync(path.join(dir, p)).size;
    } catch {
      size = 0;
    }
    return { path: p, type: "blob", size };
  });
  const tree = buildTreeSummary(entries, { truncated: false });

  const picks = pickFilesToRead(tree, { maxFiles: 16 });
  const files = [];
  for (const pick of picks) {
    try {
      const text = fs.readFileSync(path.join(dir, pick.path), "utf8");
      files.push({ path: pick.path, text: text.slice(0, 40_000) });
    } catch {
      /* binary or missing */
    }
  }
  const deps = extractDeps(files);
  const commands = extractCommands(files);
  const envVars = extractEnvVars(files);
  const apiSurface = extractApiSurface(files);
  const meta = { owner, name, fullName: `${owner}/${name}`, description: "Local checkout (indexed from disk)", defaultBranch: "HEAD", pushedAt: new Date().toISOString(), language: tree.primaryLanguage, fork: false, archived: false, stars: 0, topics: [], private: true, sizeKb: Math.round(tree.totalBytes / 1024), license: null, htmlUrl: null };
  const stack = detectStack(tree, deps, files, meta);
  const risks = assessRisks(tree, deps, files, meta);
  const readmeFile = files.find((f) => /^readme\.(md|mdx|txt|rst)$/i.test(f.path));
  const spec = {
    id: store.slug(owner, name),
    specVersion: SPEC_VERSION,
    indexedAt: new Date().toISOString(),
    ref: "working-tree",
    localPath: dir,
    ...meta,
    tree,
    readme: readmeFile ? { path: readmeFile.path, excerpt: readmeFile.text.slice(0, 4000) } : null,
    filesRead: files.map((f) => ({ path: f.path, bytes: f.text.length })),
    codeSample: buildCodeSample(tree, files),
    dependencies: deps,
    commands,
    envVars,
    apiSurface,
    stack,
    entrypoints: tree.paths.filter((p) => /(^|\/)(index|app|server)\.(js|jsx|ts|tsx)$/.test(p)).slice(0, 10),
    risks,
  };
  spec.talkability = talkabilityScore(tree, files, deps, apiSurface, risks);
  spec.summary = summarize(spec);
  spec.architecture = describeArchitecture(spec);
  store.saveRepoSpec(spec);
  return spec;
}

function walk(dir, base = dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (["node_modules", ".git", "build", "dist", "data"].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else out.push(full);
  }
  return out;
}

/** Index every repo the token can see. Incremental: skips unchanged repos. */
export async function syncAll({ force = false, deep = true, limit = 200, include = null, owner = null } = {}) {
  const metas = await gh.listRepos({ owner });
  const selected = metas
    .map(gh.normalizeRepo)
    .filter((m) => (include ? include.includes(m.fullName) : true))
    .slice(0, limit);

  const job = newJob("sync", selected.length);
  note(job, `discovered ${selected.length} repos`);

  await pool(selected, 4, async (meta) => {
    const existing = store.getRepoSpec(meta.fullName);
    const fresh =
      !force &&
      existing &&
      existing.specVersion === SPEC_VERSION &&
      existing.pushedAt === meta.pushedAt &&
      existing.ref;
    if (fresh) {
      job.done++;
      note(job, `skip ${meta.fullName} (unchanged)`);
      return;
    }
    try {
      note(job, `gitreverse ${meta.fullName}`);
      const spec = await indexRepo(meta, { deep });
      store.saveRepoSpec(spec);
      writeMcpConfig(spec);
      job.done++;
      note(job, `indexed ${meta.fullName} (${spec.tree.fileCount} files, talk ${spec.talkability})`);
    } catch (err) {
      job.failed++;
      job.done++;
      job.errors.push({ repo: meta.fullName, error: err.message });
      note(job, `failed ${meta.fullName}: ${err.message}`);
    }
  });

  finish(job);
  return job;
}

/** Per-repo MCP client config (Claude Desktop / Cursor / VS Code / generic). */
export function writeMcpConfig(spec, baseUrl = null) {
  const url = baseUrl || process.env.R2N_PUBLIC_URL || `http://localhost:${process.env.PORT || 8080}`;
  const remote = `${url.replace(/\/$/, "")}/mcp?repo=${encodeURIComponent(spec.fullName)}`;
  const cfg = {
    _comment: `GIRMCP endpoint for ${spec.fullName}. gitreverse spec built ${spec.indexedAt}.`,
    mcpServers: {
      [`girmcp-${spec.name}`.slice(0, 60)]: {
        type: "http",
        url: remote,
      },
    },
    resources: {
      spec: `${url.replace(/\/$/, "")}/api/repo/${encodeURIComponent(spec.owner)}/${encodeURIComponent(spec.name)}`,
      hostedAlternative: `https://gitmcp.io/${spec.fullName}`,
      repo: spec.htmlUrl,
    },
  };
  store.writeJson(path.join(store.MCP_DIR, `${spec.id}.json`), cfg);
  return cfg;
}

export function writeAllMcpConfigs() {
  const specs = store.listRepoSpecs();
  const configs = specs.map((s) => writeMcpConfig(s));
  const url = (process.env.R2N_PUBLIC_URL || `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, "");
  const bundle = {
    _comment: `GIRMCP — one MCP server, every repo. ${specs.length} repos indexed.`,
    mcpServers: {
      girmcp: {
        type: "http",
        url: `${url}/mcp`,
        _tools: ["list_repos", "repo_overview", "search_code", "read_file", "gitreverse", "r2n_plan", "r2n_build", "r2n_approve", "nft_metadata", "nft_mint_config", "sync_repos", "ask_repos"],
      },
      // one entry per repo, all served by the same process
      ...Object.fromEntries(
        specs.map((s) => [
          `girmcp-${s.id}`,
          { type: "http", url: `${url}/mcp?repo=${encodeURIComponent(s.fullName)}` },
        ]),
      ),
    },
    gitmcp_io: {
      note: "Hosted GitMCP endpoints also work for public repos (rate-limited, public only).",
      endpoints: specs.filter((s) => !s.private).map((s) => `https://gitmcp.io/${s.fullName}`),
    },
  };
  store.writeJson(path.join(store.DATA_DIR, "mcp.json"), bundle);
  store.writeJson(path.join(store.ROOT, "mcp.json"), bundle);
  return { bundle, configs };
}

export function stats() {
  const specs = store.listRepoSpecs();
  const st = store.state();
  const byLang = {};
  for (const s of specs) byLang[s.stack.runtime] = (byLang[s.stack.runtime] || 0) + 1;
  return {
    reposIndexed: specs.length,
    totalFiles: specs.reduce((n, s) => n + s.tree.fileCount, 0),
    totalDeps: specs.reduce((n, s) => n + s.dependencies.length, 0),
    totalEndpoints: specs.reduce((n, s) => n + s.apiSurface.length, 0),
    forks: specs.filter((s) => s.fork).length,
    avgTalkability: specs.length ? Math.round(specs.reduce((n, s) => n + s.talkability, 0) / specs.length) : 0,
    languages: Object.entries(byLang).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, count]) => ({ name, count })),
    lastSync: st.lastSync,
    syncCount: st.syncCount,
    specVersion: SPEC_VERSION,
    serverUrl: (process.env.R2N_PUBLIC_URL || `http://localhost:${process.env.PORT || 8080}`).replace(/\/$/, ""),
  };
}

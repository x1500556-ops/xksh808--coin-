// Tiny JSON-on-disk store. No database, no deps, survives restarts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");
export const DATA_DIR = process.env.R2N_DATA_DIR
  ? path.resolve(process.env.R2N_DATA_DIR)
  : path.join(ROOT, "data");
export const REPO_DIR = path.join(DATA_DIR, "repos");
export const BUILD_DIR = path.join(DATA_DIR, "builds");
export const MCP_DIR = path.join(DATA_DIR, "mcp");
export const WORKSPACE_DIR = path.join(DATA_DIR, "workspaces");

for (const dir of [DATA_DIR, REPO_DIR, BUILD_DIR, MCP_DIR, WORKSPACE_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export function slug(owner, name) {
  return `${owner}__${name}`.replace(/[^a-zA-Z0-9_.-]/g, "-");
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

export function listRepoSpecs() {
  const out = [];
  for (const entry of fs.readdirSync(REPO_DIR)) {
    if (!entry.endsWith(".json")) continue;
    const spec = readJson(path.join(REPO_DIR, entry));
    if (spec) out.push(spec);
  }
  return out;
}

export function getRepoSpec(fullName) {
  const clean = String(fullName || "").replace(/^\/+|\/+$/g, "");
  const key = clean.includes("/") ? slug(...clean.split("/").slice(0, 2)) : clean;
  return readJson(path.join(REPO_DIR, `${key.replace(/\.json$/, "")}.json`));
}

export function saveRepoSpec(spec) {
  writeJson(path.join(REPO_DIR, `${slug(spec.owner, spec.name)}.json`), spec);
}

export function state() {
  return readJson(path.join(DATA_DIR, "state.json"), { lastSync: null, syncCount: 0 });
}

export function setState(patch) {
  const next = { ...state(), ...patch };
  writeJson(path.join(DATA_DIR, "state.json"), next);
  return next;
}

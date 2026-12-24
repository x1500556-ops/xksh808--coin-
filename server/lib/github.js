// GitHub API client (REST v3). Read-only, token from GH_TOKEN / GITHUB_TOKEN.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { request } from "./net.js";

const API = process.env.GITHUB_API_URL || "https://api.github.com";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * The fine-grained tokens used in Arena can read a known owner's repos but
 * cannot always read /user. Prefer explicit configuration, then derive the
 * owner from this checkout's origin remote. Never require /user for sync.
 */
export function defaultOwner() {
  const configured =
    process.env.GH_OWNER ||
    process.env.GITHUB_REPOSITORY_OWNER ||
    process.env.R2N_OWNER ||
    process.env.GH_REPO_OWNER ||
    process.env.GITHUB_REPOSITORY?.split("/")[0] ||
    "";
  if (configured) return configured;
  try {
    const remote = execFileSync("git", ["config", "--get", "remote.origin.url"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return remote.match(/github\.com[:/]([^/]+)\//i)?.[1] || "";
  } catch {
    return "";
  }
}
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";

export const auth = {
  get token() {
    return TOKEN;
  },
  get hasToken() {
    return Boolean(TOKEN);
  },
};

const cache = new Map(); // url -> { at, data }
const TTL = 1000 * 60 * 10;

async function ghJson(path, { ttl = TTL, allow404 = false } = {}) {
  const url = path.startsWith("http") ? path : API + path;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.data;

  const res = await request(url, {
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
  });

  if (res.status === 401) throw new Error("GitHub auth failed (401) — token missing or expired");
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers["x-ratelimit-remaining"];
    if (remaining === "0" || /rate limit/i.test(res.text || "")) {
      throw new Error(`GitHub rate limit hit (reset ${res.headers["x-ratelimit-reset"]})`);
    }
  }
  if (res.status === 404 && allow404) return null;
  if (res.status >= 400) {
    throw new Error(`GitHub ${res.status} on ${path}: ${(res.text || "").slice(0, 200)}`);
  }
  cache.set(url, { at: Date.now(), data: res.json });
  return res.json;
}

export async function whoami() {
  try {
    const me = await ghJson("/user", { ttl: 1000 * 60 * 60 });
    return { login: me.login, name: me.name, avatar: me.avatar_url, repos: me.public_repos };
  } catch (err) {
    // A fine-grained PAT may not have permission for /user. The owner is
    // still known from GH_OWNER or origin, so report that instead of failing.
    const login = defaultOwner();
    if (login && /404|permission|resource not accessible/i.test(err.message)) {
      return { login, name: null, avatar: null, repos: null, fallback: true };
    }
    throw err;
  }
}

export async function listRepos({ owner, includeForks = true } = {}) {
  owner = owner || defaultOwner();
  if (!owner) {
    throw new Error("GitHub owner not configured. Set GH_OWNER (or GITHUB_REPOSITORY_OWNER) to your account name.");
  }
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await ghJson(
      `/users/${encodeURIComponent(owner)}/repos?per_page=100&page=${page}&sort=pushed&type=owner`,
    );
    if (!batch || !batch.length) break;
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return includeForks ? out : out.filter((r) => !r.fork);
}

export function normalizeRepo(r) {
  return {
    owner: r.owner?.login || r.owner,
    name: r.name,
    fullName: r.full_name || `${r.owner?.login || r.owner}/${r.name}`,
    description: r.description || "",
    private: Boolean(r.private),
    fork: Boolean(r.fork),
    archived: Boolean(r.archived),
    defaultBranch: r.default_branch || "main",
    sizeKb: r.size || 0,
    stars: r.stargazers_count || 0,
    pushedAt: r.pushed_at || null,
    updatedAt: r.updated_at || null,
    language: r.language || null,
    license: r.license?.spdx_id || null,
    topics: r.topics || [],
    homepage: r.homepage || null,
    htmlUrl: r.html_url || null,
  };
}

export async function getRepoMeta(owner, name) {
  const meta = await ghJson(`/repos/${owner}/${name}`, { allow404: true, ttl: TTL });
  return meta ? normalizeRepo(meta) : null;
}

export async function getTree(owner, name, ref) {
  const branches = [ref, "main", "master", "HEAD"].filter(Boolean);
  let lastErr = null;
  for (const branch of [...new Set(branches)]) {
    try {
      const tree = await ghJson(
        `/repos/${owner}/${name}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
        { ttl: TTL },
      );
      if (tree && Array.isArray(tree.tree)) return { ref: branch, tree };
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

// Raw file text via the contents API (kept on api.github.com so it works in
// locked-down networks that only allow GitHub's API host).
export async function getFileText(owner, name, filePath, ref) {
  const url = `${API}/repos/${owner}/${name}/contents/${encodePath(filePath)}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`;
  const res = await request(url, {
    headers: {
      accept: "application/vnd.github.raw",
      "x-github-api-version": "2022-11-28",
      ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
  });
  if (res.status === 404) return null;
  if (res.status >= 400) throw new Error(`GitHub ${res.status} reading ${owner}/${name}/${filePath}`);
  return res.text;
}

export async function searchRepos(query) {
  const q = encodeURIComponent(`${query} user:${(await whoami()).login}`);
  return ghJson(`/search/repositories?q=${q}&per_page=20`);
}

export function rateLimitHeaders() {
  return cache.get("__rate") || null;
}

function encodePath(p) {
  return String(p)
    .split("/")
    .filter((s) => s.length)
    .map((s) => encodeURIComponent(s))
    .join("/");
}

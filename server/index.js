// GIRMCP + R2N builder server — zero dependencies, Node 18+.
// Serves: MCP endpoint (/mcp), JSON API (/api/*), and the builder UI (/).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./lib/store.js";
import * as gh from "./lib/github.js";
import * as indexer from "./lib/indexer.js";
import * as retrieval from "./lib/retrieval.js";
import * as r2n from "./lib/r2n.js";
import * as mcp from "./lib/mcp.js";
import * as workspace from "./lib/workspace.js";
import { repoCardSvg } from "./lib/card.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(HERE, "..", "app");
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, accept, authorization, mcp-session-id, mcp-protocol-version",
    "access-control-allow-methods": "GET,POST,OPTIONS,DELETE",
    "cache-control": "no-store",
    ...headers,
  });
  if (body == null) return res.end();
  res.end(body);
}

function json(res, status, obj) {
  send(res, status, JSON.stringify(obj), { "content-type": "application/json; charset=utf-8" });
}

function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("invalid JSON body");
  }
}

async function readWorkspaceBody(req) {
  const body = await readJsonBody(req).catch((err) => {
    err.status = err.message === "payload too large" ? 413 : 400;
    throw err;
  });
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    const err = new Error("JSON object body required");
    err.status = 400;
    throw err;
  }
  return body;
}

function baseUrl(req) {
  const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0];
  const host = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

// Generated files are useful locally, but API responses must point back to
// the same origin as the preview instead of telling a browser to call localhost.
function withPublicBase(value, base) {
  if (typeof value === "string") {
    return value.replace(/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?/i, base);
  }
  if (Array.isArray(value)) return value.map((item) => withPublicBase(item, base));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withPublicBase(item, base)]));
  }
  return value;
}

function serveStatic(res, urlPath) {
  const rel = decodeURIComponent(urlPath.replace(/^\/+/, "")) || "index.html";
  const root = path.resolve(APP_DIR);
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) return send(res, 403, "forbidden");
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return send(res, 404, "not found");
  return send(res, 200, fs.readFileSync(full), { "content-type": MIME[path.extname(full)] || "application/octet-stream" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;
  const method = req.method || "GET";

  if (method === "OPTIONS") return send(res, 204, null);

  try {
    /* ------------------------------- MCP ------------------------------- */
    if (pathname === "/mcp" || pathname === "/sse" || pathname === "/message") {
      const repoHint = url.searchParams.get("repo");
      if (method === "GET") {
        // Discovery / health for humans and simple clients.
        return json(res, 200, {
          server: mcp.capabilities.server,
          transport: "streamable-http",
          protocolVersion: mcp.capabilities.protocolVersion,
          tools: mcp.capabilities.tools,
          repo: repoHint || null,
          hint: "POST JSON-RPC 2.0 here. Example: {\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}",
        });
      }
      const raw = await readBody(req);
      const out = await mcp.handleHttp(raw, { repo: repoHint, baseUrl: baseUrl(req) });
      if (!out.json) return send(res, out.status, null);
      return send(res, out.status, JSON.stringify(out.json), { "content-type": "application/json; charset=utf-8" });
    }

    /* ------------------------------ health ----------------------------- */
    if (pathname === "/api/health") {
      return json(res, 200, {
        ok: true,
        server: mcp.capabilities.server,
        github: { token: gh.auth.hasToken },
        indexed: store.listRepoSpecs().length,
        uptimeSeconds: Math.round(process.uptime()),
      });
    }

    if (pathname === "/api/stats") return json(res, 200, indexer.stats());

    if (pathname === "/api/me") {
      if (!gh.auth.hasToken) return json(res, 200, { authenticated: false });
      try {
        const me = await gh.whoami();
        return json(res, 200, { authenticated: true, ...me });
      } catch (err) {
        return json(res, 200, { authenticated: false, error: err.message });
      }
    }

    /* ------------------------------ repos ------------------------------ */
    if (pathname === "/api/repos") {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const list = store
        .listRepoSpecs()
        .filter((s) => !q || `${s.fullName} ${s.description}`.toLowerCase().includes(q))
        .sort((a, b) => (b.pushedAt || "").localeCompare(a.pushedAt || ""))
        .map((s) => ({
          fullName: s.fullName,
          owner: s.owner,
          name: s.name,
          description: s.description,
          runtime: s.stack.runtime,
          stack: s.stack.labels,
          files: s.tree.fileCount,
          codeFiles: s.tree.codeFiles,
          deps: s.dependencies.length,
          endpoints: s.apiSurface.length,
          talkability: s.talkability,
          fork: s.fork,
          private: s.private,
          archived: s.archived,
          license: s.license,
          pushedAt: s.pushedAt,
          htmlUrl: s.htmlUrl,
          indexedAt: s.indexedAt,
          localPath: s.localPath || null,
        }));
      return json(res, 200, { count: list.length, repos: list, stats: indexer.stats() });
    }

    // /api/repo/:owner/:name[/file][/card.svg]
    const repoMatch = pathname.match(/^\/api\/repo\/([^/]+)\/([^/]+)(\/[a-z.]+)?$/);
    if (repoMatch) {
      const [, owner, name, tail] = repoMatch;
      const spec = store.getRepoSpec(`${decodeURIComponent(owner)}/${decodeURIComponent(name)}`);
      if (!spec) return json(res, 404, { error: "repo not indexed", repo: `${owner}/${name}` });
      if (tail === "/card.svg") {
        return send(res, 200, repoCardSvg(spec), { "content-type": "image/svg+xml", "cache-control": "public, max-age=300" });
      }
      if (tail === "/file") {
        const filePath = url.searchParams.get("path");
        if (!filePath) return json(res, 400, { error: "path query param required" });
        try {
          const file = await retrieval.readRepoFile(spec.fullName, filePath);
          return json(res, 200, file);
        } catch (err) {
          const forbidden = /escapes repo|restricted/i.test(err.message);
          return json(res, forbidden ? 403 : 404, { error: err.message });
        }
      }
      return json(res, 200, spec);
    }

    /* ------------------------------ search ----------------------------- */
    if (pathname === "/api/search") {
      const q = url.searchParams.get("q") || "";
      const repo = url.searchParams.get("repo");
      const limit = Number(url.searchParams.get("limit") || 40);
      return json(res, 200, retrieval.search(q, { repos: repo ? [repo] : [], limit }));
    }

    if (pathname === "/api/chat" && method === "POST") {
      const body = await readJsonBody(req);
      if (!body.message) return json(res, 400, { error: "message required" });
      const answer = await retrieval.chat({ message: body.message, repos: body.repos || [], history: body.history || [] });
      return json(res, 200, answer);
    }

    /* ------------------------------- sync ------------------------------ */
    if (pathname === "/api/sync" && method === "POST") {
      const body = await readJsonBody(req).catch(() => ({}));
      if (!gh.auth.hasToken) return json(res, 400, { error: "No GitHub token in the server environment (GH_TOKEN)." });
      indexer
        .syncAll({ force: Boolean(body.force), deep: body.deep !== false, include: body.repos || null, limit: body.limit || 200 })
        .then(() => indexer.writeAllMcpConfigs())
        .catch((err) => console.error("[sync]", err.message));
      await new Promise((r) => setTimeout(r, 120));
      const job = indexer.activeJobInfo();
      return json(res, 202, { started: true, job });
    }

    if (pathname.startsWith("/api/jobs/")) {
      const job = indexer.getJob(pathname.split("/")[3]);
      return job ? json(res, 200, job) : json(res, 404, { error: "no such job" });
    }

    if (pathname === "/api/local/index" && method === "POST") {
      const body = await readJsonBody(req).catch(() => ({}));
      const dir = path.resolve(body.dir || store.ROOT);
      const root = path.resolve(store.ROOT);
      // The public preview must not become an arbitrary filesystem reader.
      if (dir !== root && !dir.startsWith(`${root}${path.sep}`)) {
        return json(res, 403, { error: "local indexing is restricted to this checkout" });
      }
      const spec = indexer.indexLocalRepo(dir, { owner: body.owner || "local", name: body.name || path.basename(dir) });
      indexer.writeMcpConfig(spec);
      return json(res, 200, spec);
    }

    /* -------------------------------- r2n ------------------------------ */
    if (pathname === "/api/r2n/plan" && method === "POST") {
      const body = await readJsonBody(req);
      const plan = r2n.plan({
        repoRefs: body.repos || [],
        goal: body.goal,
        mode: body.mode,
        name: body.name,
        kind: body.kind,
        baseUrl: baseUrl(req),
      });
      return json(res, 200, plan);
    }

    if (pathname === "/api/r2n/build" && method === "POST") {
      const body = await readJsonBody(req);
      const pack = r2n.buildPack({ planId: body.planId, plan: body.plan || null, mode: body.mode });
      return json(res, 200, pack);
    }

    // Approval is an explicit local record, never an automatic publish/push.
    if (pathname === "/api/r2n/approve" && method === "POST") {
      const body = await readJsonBody(req);
      if (body.approved !== true) return json(res, 400, { error: "Explicit approval is required" });
      const approval = r2n.approvePack(body.packId, { approved: true });
      return json(res, 200, approval);
    }

    if (pathname.startsWith("/api/r2n/pack/")) {
      const rest = pathname.slice("/api/r2n/pack/".length);
      if (rest.endsWith(".zip")) {
        const id = rest.replace(/\.zip$/, "");
        const zipPath = r2n.packZipPath(id);
        if (!zipPath) return json(res, 404, { error: "pack not found" });
        return send(res, 200, fs.readFileSync(zipPath), {
          "content-type": "application/zip",
          "content-disposition": `attachment; filename="${id}.zip"`,
        });
      }
      const m = rest.match(/^([^/]+)\/file\/(.+)$/);
      if (m) {
        const content = r2n.packFile(m[1], m[2]);
        if (content == null) return json(res, 404, { error: "file not found" });
        return send(res, 200, content, { "content-type": MIME[path.extname(m[2])] || "text/plain; charset=utf-8" });
      }
      return json(res, 404, { error: "unknown pack route" });
    }

    /* ------------------------------ nft config ------------------------- */
    // The coin layer under the UI reads the same config as the minting dapp.
    if (pathname === "/api/nft/config") {
      const candidates = [
        path.join(store.ROOT, "public/config/config.json"),
        path.join(store.ROOT, "config/config.json"),
      ];
      for (const file of candidates) {
        if (fs.existsSync(file)) {
          try {
            const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
            return json(res, 200, { ...cfg, source: path.relative(store.ROOT, file) });
          } catch { /* fall through */ }
        }
      }
      return json(res, 200, { NFT_NAME: "R2N", SYMBOL: "MENE", source: null, note: "no dapp config found" });
    }

    // Mint-ready metadata is a draft artifact. These routes never sign or
    // send a transaction; the generated mint config keeps a zero address.
    if (pathname === "/api/nft/metadata") {
      const repo = url.searchParams.get("repo") || store.listRepoSpecs()[0]?.fullName;
      const spec = store.getRepoSpec(repo);
      if (!spec) return json(res, 404, { error: "repo not indexed", repo });
      const metadata = r2n.nftMetadata(spec, { baseUrl: baseUrl(req) });
      if (url.searchParams.get("download") === "1") {
        return send(res, 200, JSON.stringify(metadata, null, 2), {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="${spec.id}-metadata.json"`,
        });
      }
      return json(res, 200, metadata);
    }

    if (pathname === "/api/nft/mint-config") {
      const refs = (url.searchParams.get("repos") || url.searchParams.get("repo") || "")
        .split(",")
        .filter(Boolean);
      const specs = refs.map((ref) => store.getRepoSpec(ref)).filter(Boolean);
      const picked = specs.length ? specs : store.listRepoSpecs().slice(0, 8);
      return json(res, 200, {
        ...r2n.mintConfig(picked, { name: "BYOXKSH808", symbol: "MENE" }),
        status: "draft-template",
        transactions: false,
      });
    }

    /* -------------------------------- mcp config ----------------------- */
    if (pathname === "/api/mcp/config") {
      const format = url.searchParams.get("format") || "json";
      const bundle = store.readJson(path.join(store.DATA_DIR, "mcp.json")) || indexer.writeAllMcpConfigs().bundle;
      if (format === "claude") {
        return json(res, 200, { mcpServers: { girmcp: { command: "npx", args: ["-y", "mcp-remote", `${baseUrl(req)}/mcp`] } } });
      }
      if (format === "cursor") return json(res, 200, withPublicBase(bundle, baseUrl(req)));
      return json(res, 200, withPublicBase(bundle, baseUrl(req)));
    }

    if (pathname === "/api/mcp/tools") return json(res, 200, mcp.capabilities);

    /* ----------------------------- workspaces -------------------------- */
    if (pathname === "/api/workspaces") {
      if (method === "GET") {
        const workspaces = workspace.listWorkspaces();
        return json(res, 200, { count: workspaces.length, workspaces });
      }
      if (method === "POST") {
        const body = await readWorkspaceBody(req);
        return json(res, 201, workspace.createWorkspace({ name: body.name }));
      }
      return json(res, 405, { error: "method not allowed" });
    }

    const workspaceMatch = pathname.match(/^\/api\/workspaces\/([^/]+)(?:\/(.*))?$/);
    if (workspaceMatch) {
      const tail = workspaceMatch[2] || "";
      try {
        const workspaceId = decodeURIComponent(workspaceMatch[1]);
        if (!tail) {
          if (method !== "GET") return json(res, 405, { error: "method not allowed" });
          return json(res, 200, workspace.workspaceDetail(workspaceId));
        }
        if (tail.startsWith("preview/api/")) {
          if (!["GET", "POST"].includes(method)) return json(res, 405, { error: "method not allowed" });
          const body = method === "POST" ? await readWorkspaceBody(req) : {};
          const result = workspace.previewApi(workspaceId, method, tail.slice("preview/".length), body);
          return json(res, result.status, result.body);
        }
        if (tail === "file") {
          if (method === "GET") {
            return json(res, 200, workspace.readWorkspaceFile(workspaceId, url.searchParams.get("path")));
          }
          if (method === "POST") {
            const body = await readWorkspaceBody(req);
            return json(res, 200, workspace.writeWorkspaceFile(workspaceId, body.path, body.content, { createOnly: body.createOnly === true }));
          }
          return json(res, 405, { error: "method not allowed" });
        }
        if (tail === "agent/draft" && method === "POST") {
          const body = await readWorkspaceBody(req);
          return json(res, 201, workspace.draftAgent(workspaceId, body.message));
        }
        if (tail === "agent/approve" && method === "POST") {
          const body = await readWorkspaceBody(req);
          return json(res, 200, workspace.approveDraft(workspaceId, body.draftId, { approved: body.approved === true }));
        }
        if (tail === "command" && method === "POST") {
          const body = await readWorkspaceBody(req);
          return json(res, 200, await workspace.runWorkspaceCommand(workspaceId, body.command));
        }
        if (tail === "download" && method === "GET") {
          const zip = workspace.downloadWorkspace(workspaceId);
          return send(res, 200, zip, {
            "content-type": "application/zip",
            "content-disposition": `attachment; filename="${workspaceId}.zip"`,
          });
        }
        if ((tail === "preview" || tail.startsWith("preview/")) && method === "GET") {
          const filePath = tail === "preview" ? "index.html" : decodeURIComponent(tail.slice("preview/".length));
          const file = workspace.previewFile(workspaceId, filePath || "index.html");
          return send(res, 200, file.body, { "content-type": file.type });
        }
        return json(res, 404, { error: "workspace route not found" });
      } catch (err) {
        return json(res, err.status || (err instanceof URIError ? 400 : 500), { error: err.message });
      }
    }

    /* ------------------------------- static ---------------------------- */
    if (pathname === "/" || pathname === "/index.html") return serveStatic(res, "index.html");
    if (pathname.startsWith("/assets/") || pathname.startsWith("/app/")) {
      return serveStatic(res, pathname.replace(/^\/(assets|app)\//, ""));
    }
    if (!pathname.startsWith("/api/") && !pathname.startsWith("/mcp")) return serveStatic(res, pathname);

    return json(res, 404, { error: "not found", path: pathname });
  } catch (err) {
    console.error("[error]", pathname, err.message);
    return json(res, err.status || (err instanceof URIError ? 400 : 500), { error: err.message });
  }
});

server.listen(PORT, HOST, async () => {
  const specs = store.listRepoSpecs();
  console.log(`\n  GIRMCP + R2N builder`);
  console.log(`  ui    http://localhost:${PORT}`);
  console.log(`  mcp   http://localhost:${PORT}/mcp   (POST JSON-RPC, ?repo=owner/name to scope)`);
  console.log(`  api   http://localhost:${PORT}/api/stats`);
  console.log(`  repos ${specs.length} indexed · github ${gh.auth.hasToken ? "authenticated" : "NO TOKEN"}\n`);
});

process.on("SIGTERM", () => server.close(() => process.exit(0)));
process.on("SIGINT", () => server.close(() => process.exit(0)));

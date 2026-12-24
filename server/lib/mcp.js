// GIRMCP — one MCP server for every repo.
// JSON-RPC 2.0 over HTTP (MCP "streamable HTTP" transport, JSON responses).
// Works with Claude Desktop / Cursor / VS Code / any MCP client that speaks http.
import * as store from "./store.js";
import * as gh from "./github.js";
import * as retrieval from "./retrieval.js";
import * as indexer from "./indexer.js";
import * as r2n from "./r2n.js";

const PROTOCOL = "2025-06-18";
const SERVER = { name: "girmcp", version: "1.0.0", title: "GIRMCP — Git Reverse + MCP" };

const TOOLS = [
  {
    name: "list_repos",
    title: "List repos",
    description: "List every indexed repo with language, file count, endpoint count and talkability score. Start here.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional substring filter on repo name/description" },
        limit: { type: "number", description: "Max repos to return (default 100)" },
      },
    },
  },
  {
    name: "repo_overview",
    title: "Repo overview",
    description: "One-paragraph overview of a repo: stack, entrypoints, directory map, risks, how it runs.",
    inputSchema: {
      type: "object",
      properties: { repo: { type: "string", description: "owner/name or just name" } },
      required: ["repo"],
    },
  },
  {
    name: "gitreverse",
    title: "gitreverse spec",
    description: "Full reverse-engineered spec for a repo: architecture layers, API surface, dependencies, env vars, commands, risks. Use before modifying anything.",
    inputSchema: {
      type: "object",
      properties: {
        repo: { type: "string" },
        section: { type: "string", enum: ["all", "architecture", "api", "deps", "env", "commands", "risks", "tree"] },
      },
      required: ["repo"],
    },
  },
  {
    name: "search_code",
    title: "Search code + paths",
    description: "Search file paths, endpoints, dependencies, commands and readme text across all repos.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        repo: { type: "string", description: "Restrict to one repo" },
        limit: { type: "number" },
      },
      required: ["query"],
    },
  },
  {
    name: "read_file",
    title: "Read file",
    description: "Return the exact contents of a file from a repo (max 60k chars).",
    inputSchema: {
      type: "object",
      properties: { repo: { type: "string" }, path: { type: "string" } },
      required: ["repo", "path"],
    },
  },
  {
    name: "r2n_plan",
    title: "R2N build plan",
    description: "Generate a phased Repo → Next build plan from one or more repos (roles, reuse list, integrations, risks, estimate).",
    inputSchema: {
      type: "object",
      properties: {
        repos: { type: "array", items: { type: "string" } },
        goal: { type: "string" },
        mode: { type: "string", enum: ["app", "nft", "both"] },
        kind: { type: "string", enum: ["website", "editor", "phone", "game", "poster", "video", "chatbot", "shop"] },
        name: { type: "string" },
      },
    },
  },
  {
    name: "r2n_build",
    title: "R2N build pack",
    description: "Generate a downloadable starter pack (app shell, plan, provenance, MCP config, optional NFT metadata) from a plan or inline selection.",
    inputSchema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        repos: { type: "array", items: { type: "string" } },
        goal: { type: "string" },
        mode: { type: "string", enum: ["app", "nft", "both"] },
        kind: { type: "string", enum: ["website", "editor", "phone", "game", "poster", "video", "chatbot", "shop"] },
      },
    },
  },
  {
    name: "r2n_approve",
    title: "Approve R2N draft",
    description: "Record explicit approval for a generated local draft pack. This does not push, publish, mint, or send a wallet transaction.",
    inputSchema: {
      type: "object",
      properties: {
        pack_id: { type: "string" },
        approved: { type: "boolean", description: "Must be true to record approval" },
      },
      required: ["pack_id", "approved"],
    },
  },
  {
    name: "nft_metadata",
    title: "NFT metadata",
    description: "ERC-721 metadata (with repo provenance attributes and spec hash) for a repo — the mint-ready R2N artifact.",
    inputSchema: {
      type: "object",
      properties: { repo: { type: "string" } },
      required: ["repo"],
    },
  },
  {
    name: "nft_mint_config",
    title: "Mint config",
    description: "Drop-in public/config/config.json for this checkout's minting dapp, seeded from the selected repos.",
    inputSchema: {
      type: "object",
      properties: { repos: { type: "array", items: { type: "string" } }, name: { type: "string" }, symbol: { type: "string" } },
    },
  },
  {
    name: "sync_repos",
    title: "Sync / gitreverse repos",
    description: "Discover repos from GitHub and build/refresh their gitreverse specs. Returns a job id.",
    inputSchema: {
      type: "object",
      properties: {
        force: { type: "boolean" },
        repos: { type: "array", items: { type: "string" }, description: "Limit to these full names" },
      },
    },
  },
  {
    name: "ask_repos",
    title: "Ask my repos",
    description: "Natural-language question answered from indexed specs, with citations. Same engine as the Talk tab.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string" },
        repos: { type: "array", items: { type: "string" } },
      },
      required: ["question"],
    },
  },
];

function text(value) {
  return [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }];
}

function requireRepo(specs, repo) {
  const spec = retrieval.resolveSpecs([repo])[0];
  if (!spec) throw new Error(`Unknown repo "${repo}". Call list_repos to see what is indexed.`);
  return spec;
}

async function callTool(name, args = {}, ctx = {}) {
  switch (name) {
    case "list_repos": {
      const q = (args.query || "").toLowerCase();
      const specs = store
        .listRepoSpecs()
        .filter((s) => !q || `${s.name} ${s.description}`.toLowerCase().includes(q))
        .sort((a, b) => b.talkability - a.talkability)
        .slice(0, args.limit || 100)
        .map((s) => ({
          repo: s.fullName,
          runtime: s.stack.runtime,
          stack: s.stack.labels.slice(0, 4),
          files: s.tree.fileCount,
          endpoints: s.apiSurface.length,
          talkability: s.talkability,
          fork: s.fork,
          pushedAt: s.pushedAt,
        }));
      return { content: text({ count: specs.length, repos: specs }) };
    }
    case "repo_overview": {
      const s = requireRepo(null, args.repo);
      const body = [
        `# ${s.fullName}`,
        s.description || "(no description)",
        "",
        `Runtime: ${s.stack.runtime}`,
        `Stack: ${s.stack.labels.join(", ") || "n/a"}`,
        `Files: ${s.tree.fileCount} (${s.tree.codeFiles} code) · ${Math.round(s.tree.codeBytes / 1024)} KB code`,
        `Languages: ${s.tree.languages.slice(0, 5).map((l) => `${l.name} ${l.percent}%`).join(", ")}`,
        `Talkability: ${s.talkability}/100`,
        "",
        `Entrypoints: ${s.entrypoints.slice(0, 6).join(", ") || "none detected"}`,
        `Top dirs: ${s.tree.topDirs.slice(0, 8).map((d) => `${d.dir} (${d.count})`).join(", ")}`,
        "",
        `Architecture: ${(s.architecture?.layers || []).map((l) => `${l.layer}(${l.dirs.join("/")})`).join(" → ") || "flat"}`,
        `Flows: ${(s.architecture?.flows || []).map((f) => f.name).join(" · ") || "n/a"}`,
        "",
        `Run: ${s.commands.slice(0, 6).map((c) => c.command).join(" | ") || "no declared scripts"}`,
        `Env: ${s.envVars.slice(0, 10).join(", ") || "none detected"}`,
        "",
        `Risks: ${s.risks.map((r) => `[${r.level}] ${r.issue}`).join(" ") || "none"}`,
      ].join("\n");
      return { content: text(body) };
    }
    case "gitreverse": {
      const s = requireRepo(null, args.repo);
      const section = args.section || "all";
      const map = {
        architecture: s.architecture,
        api: s.apiSurface,
        deps: s.dependencies,
        env: s.envVars,
        commands: s.commands,
        risks: s.risks,
        tree: { topDirs: s.tree.topDirs, languages: s.tree.languages, entrypoints: s.entrypoints, files: s.tree.paths.slice(0, 400) },
      };
      if (section !== "all") return { content: text(map[section] ?? {}) };
      return { content: text({ spec: s, note: `${s.tree.paths.length} paths indexed; call read_file for exact contents.` }) };
    }
    case "search_code": {
      const res = retrieval.search(args.query, { repos: args.repo ? [args.repo] : [], limit: args.limit || 25 });
      return { content: text(res.hits.length ? res.hits : { note: "no matches", query: args.query }) };
    }
    case "read_file": {
      const file = await retrieval.readRepoFile(args.repo, args.path);
      return { content: text(`${file.repo}/${file.path}${file.truncated ? " (truncated)" : ""}\n\n${file.text}`) };
    }
    case "r2n_plan": {
      const p = r2n.plan({
        repoRefs: args.repos || (ctx.repo ? [ctx.repo] : []),
        goal: args.goal,
        mode: args.mode,
        name: args.name,
        kind: args.kind,
        baseUrl: ctx.baseUrl || null,
      });
      return { content: text(p) };
    }
    case "r2n_build": {
      const p = args.plan_id
        ? null
        : r2n.plan({
            repoRefs: args.repos || (ctx.repo ? [ctx.repo] : []),
            goal: args.goal,
            mode: args.mode,
            kind: args.kind,
            baseUrl: ctx.baseUrl || null,
          });
      const pack = r2n.buildPack({ planId: args.plan_id || p.id, mode: args.mode });
      return { content: text({ ...pack, note: `Download: ${ctx.baseUrl || ""}${pack.downloadUrl}` }) };
    }
    case "r2n_approve": {
      const approval = r2n.approvePack(args.pack_id, { approved: args.approved === true });
      return { content: text(approval) };
    }
    case "nft_metadata": {
      const s = requireRepo(null, args.repo);
      return { content: text(r2n.nftMetadata(s, { baseUrl: ctx.baseUrl || null })) };
    }
    case "nft_mint_config": {
      const specs = (args.repos || (ctx.repo ? [ctx.repo] : [])).map((r) => requireRepo(null, r));
      const picked = specs.length ? specs : store.listRepoSpecs();
      return { content: text(r2n.mintConfig(picked, { name: args.name, symbol: args.symbol })) };
    }
    case "sync_repos": {
      const job = await indexer.syncAll({ force: Boolean(args.force), include: args.repos || null });
      return { content: text({ job: job.id, indexed: job.done - job.failed, failed: job.failed, errors: job.errors.slice(0, 10) }) };
    }
    case "ask_repos": {
      const res = await retrieval.chat({ message: args.question, repos: args.repos || (ctx.repo ? [ctx.repo] : []) });
      return { content: text(res.answer), structuredContent: res };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export function listResources() {
  return store.listRepoSpecs().map((s) => ({
    uri: `girmcp://repo/${s.fullName}`,
    name: `${s.name} spec`,
    title: s.fullName,
    description: s.summary,
    mimeType: "application/json",
  }));
}

/** Handle one JSON-RPC message. Returns a response object or null for notifications. */
export async function handleMessage(msg, ctx = {}) {
  if (!msg || typeof msg !== "object") return rpcError(null, -32600, "invalid request");
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  try {
    switch (method) {
      case "initialize":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: params?.protocolVersion && params.protocolVersion < PROTOCOL ? params.protocolVersion : PROTOCOL,
            capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, logging: {} },
            serverInfo: SERVER,
            instructions:
              "GIRMCP indexes every repo owned by this GitHub account. Use list_repos → repo_overview → gitreverse before changing code, read_file for exact contents, and r2n_plan/r2n_build to build from the repos. Generated packs are drafts: r2n_approve records your explicit approval only; it never pushes, publishes, mints, or signs a wallet transaction.",
          },
        };
      case "notifications/initialized":
      case "notifications/cancelled":
        return null;
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      case "tools/call": {
        const name = params?.name;
        if (!TOOLS.some((t) => t.name === name)) return rpcError(id, -32602, `unknown tool ${name}`);
        try {
          const out = await callTool(name, params?.arguments || {}, ctx);
          return { jsonrpc: "2.0", id, result: out };
        } catch (err) {
          return { jsonrpc: "2.0", id, result: { content: text(`Error: ${err.message}`), isError: true } };
        }
      }
      case "resources/list":
        return { jsonrpc: "2.0", id, result: { resources: listResources(), nextCursor: undefined } };
      case "resources/read": {
        const uri = params?.uri || "";
        const full = uri.replace(/^girmcp:\/\/repo\//, "");
        const spec = store.getRepoSpec(decodeURIComponent(full));
        if (!spec) return rpcError(id, -32602, `unknown resource ${uri}`);
        return {
          jsonrpc: "2.0",
          id,
          result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(spec, null, 2) }] },
        };
      }
      case "resources/templates/list":
        return { jsonrpc: "2.0", id, result: { resourceTemplates: [{ uriTemplate: "girmcp://repo/{owner}/{name}", name: "repo spec", description: "gitreverse spec as JSON" }] } };
      case "prompts/list":
        return { jsonrpc: "2.0", id, result: { prompts: [] } };
      case "completion/complete":
        return { jsonrpc: "2.0", id, result: { completion: { values: [], total: 0, hasMore: false } } };
      case "logging/setLevel":
        return { jsonrpc: "2.0", id, result: {} };
      default:
        if (isNotification) return null;
        return rpcError(id, -32601, `method not found: ${method}`);
    }
  } catch (err) {
    if (isNotification) return null;
    return rpcError(id, -32603, err.message);
  }
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/** HTTP entrypoint: accepts a single message or a batch. */
export async function handleHttp(body, ctx = {}) {
  let payload;
  try {
    payload = typeof body === "string" ? JSON.parse(body) : body;
  } catch {
    return { status: 400, json: rpcError(null, -32700, "parse error") };
  }

  if (Array.isArray(payload)) {
    const results = [];
    for (const msg of payload) {
      const res = await handleMessage(msg, ctx);
      if (res) results.push(res);
    }
    return results.length ? { status: 200, json: results } : { status: 202, json: null };
  }

  const res = await handleMessage(payload, ctx);
  return res ? { status: 200, json: res } : { status: 202, json: null };
}

export const capabilities = {
  tools: TOOLS.map((t) => t.name),
  server: SERVER,
  protocolVersion: PROTOCOL,
  github: { authenticated: gh.auth.hasToken },
};

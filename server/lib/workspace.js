// Browser project workspaces: real files, safe previews, and approval-based
// agent drafts. No arbitrary shell or background process is exposed over HTTP.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import * as store from "./store.js";
import { zipFiles } from "./zip.js";

const execFileAsync = promisify(execFile);
const ROOT = store.WORKSPACE_DIR;
const MAX_FILE_BYTES = 200_000;
const MAX_FILES = 200;

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function id(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
}

function cleanId(value) {
  const clean = String(value || "");
  if (!/^ws-[a-zA-Z0-9_-]+$/.test(clean)) throw httpError("Invalid workspace id");
  return clean;
}

function workspaceDir(workspaceId) {
  const clean = cleanId(workspaceId);
  const root = path.resolve(ROOT);
  const dir = path.resolve(root, clean);
  if (path.dirname(dir) !== root) throw httpError("Invalid workspace path");
  return dir;
}

function projectDir(workspaceId) {
  return path.join(workspaceDir(workspaceId), "project");
}

function manifestFile(workspaceId) {
  return path.join(workspaceDir(workspaceId), "workspace.json");
}

export function getWorkspace(workspaceId) {
  const file = manifestFile(workspaceId);
  const manifest = store.readJson(file);
  if (!manifest) throw httpError("Workspace not found", 404);
  return manifest;
}

function saveManifest(manifest) {
  store.writeJson(manifestFile(manifest.id), manifest);
}

export function listWorkspaces() {
  const out = [];
  let entries = [];
  try { entries = fs.readdirSync(ROOT, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("ws-")) continue;
    try {
      const manifest = getWorkspace(entry.name);
      out.push(summary(manifest));
    } catch { /* ignore incomplete workspaces */ }
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function summary(manifest) {
  return {
    id: manifest.id,
    name: manifest.name,
    template: manifest.template,
    branch: manifest.branch,
    status: manifest.status,
    createdAt: manifest.createdAt,
    updatedAt: manifest.updatedAt,
    gitInitialized: Boolean(manifest.gitInitialized),
  };
}

export function workspaceDetail(workspaceId) {
  const manifest = getWorkspace(workspaceId);
  return { ...manifest, files: listFiles(workspaceId) };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function assertRealParent(root, full) {
  const realRoot = fs.realpathSync(root);
  let parent = path.dirname(full);
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  const realParent = fs.realpathSync(parent);
  if (realParent !== realRoot && !realParent.startsWith(`${realRoot}${path.sep}`)) {
    throw httpError("Workspace path escapes through a symlink", 403);
  }
  if (fs.existsSync(full)) {
    const realFull = fs.realpathSync(full);
    if (realFull !== realRoot && !realFull.startsWith(`${realRoot}${path.sep}`)) {
      throw httpError("Workspace path escapes through a symlink", 403);
    }
  }
}

function safePath(root, candidate, { publicRoot = false } = {}) {
  const raw = String(candidate || "");
  if (!raw || raw.includes("\0") || raw.includes("\\") || path.isAbsolute(raw)) {
    throw httpError("Invalid workspace file path");
  }
  const resolvedRoot = path.resolve(root);
  const full = path.resolve(resolvedRoot, raw);
  if (full === resolvedRoot || !full.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw httpError("Workspace path escapes the project", 403);
  }
  const rel = path.relative(resolvedRoot, full).split(path.sep).join("/");
  const parts = rel.split("/");
  if (parts.includes(".git") || parts.includes("node_modules") || parts.includes("drafts")) {
    throw httpError("That workspace path is not editable", 403);
  }
  if (!publicRoot && (rel === "workspace.json" || rel.startsWith("drafts/"))) {
    throw httpError("Workspace metadata is not editable", 403);
  }
  assertRealParent(resolvedRoot, full);
  return { full, rel };
}

function readProjectFile(workspaceId, filePath) {
  const root = projectDir(workspaceId);
  const { full, rel } = safePath(root, filePath);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw httpError(`File not found: ${rel}`, 404);
  const stat = fs.statSync(full);
  if (stat.size > MAX_FILE_BYTES) throw httpError("File is too large to edit in the preview", 413);
  const text = fs.readFileSync(full, "utf8");
  if (text.includes("\0")) throw httpError("Binary files are not editable here", 415);
  return { path: rel, text, bytes: stat.size };
}

export function readWorkspaceFile(workspaceId, filePath) {
  getWorkspace(workspaceId);
  return readProjectFile(workspaceId, filePath);
}

function writeAtomic(full, data) {
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const temp = path.join(path.dirname(full), `.${path.basename(full)}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`);
  fs.writeFileSync(temp, data);
  fs.renameSync(temp, full);
}

export function writeWorkspaceFile(workspaceId, filePath, content, { createOnly = false } = {}) {
  const manifest = getWorkspace(workspaceId);
  if (typeof content !== "string") throw httpError("File content must be text");
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw httpError("File is too large", 413);
  const root = projectDir(workspaceId);
  const { full, rel } = safePath(root, filePath);
  if (createOnly && fs.existsSync(full)) throw httpError(`Refusing to overwrite existing file: ${rel}`, 409);
  if (!fs.existsSync(full) && listFiles(workspaceId).length >= MAX_FILES) throw httpError("Workspace file limit reached", 413);
  writeAtomic(full, content);
  manifest.updatedAt = new Date().toISOString();
  manifest.lastEditedBy = "user";
  saveManifest(manifest);
  return { workspaceId, path: rel, bytes: Buffer.byteLength(content), updatedAt: manifest.updatedAt };
}

function listFiles(workspaceId) {
  const root = projectDir(workspaceId);
  const out = [];
  function walk(dir, base = root) {
    if (out.length >= MAX_FILES) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if ([".git", "node_modules", "drafts"].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, base);
      else if (entry.isFile()) {
        const rel = path.relative(base, full).split(path.sep).join("/");
        out.push({ path: rel, bytes: fs.statSync(full).size });
        if (out.length >= MAX_FILES) return;
      }
    }
  }
  walk(root);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function templateFiles(name) {
  const safeName = escapeHtml(name);
  return [
    {
      name: "package.json",
      data: `${JSON.stringify({ name: "byo-fullstack-workspace", version: "1.0.0", private: true, type: "module", scripts: { start: "node server.js", check: "node --check server.js && node --check public/app.js" } }, null, 2)}\n`,
    },
    {
      name: "server.js",
      data: `import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(HERE, "public");
const PORT = Number(process.env.PORT || 3000);
const items = [{ id: 1, text: "Welcome to your BYO fullstack app" }];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

function sendJson(res, value, status = 200) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  if (url.pathname === "/api/health") return sendJson(res, { ok: true, service: "byo-fullstack" });
  if (url.pathname === "/api/items" && req.method === "GET") return sendJson(res, { items });
  if (url.pathname === "/api/items" && req.method === "POST") {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 10000) req.destroy();
    });
    req.on("end", () => {
      try {
        const input = JSON.parse(raw || "{}");
        const text = String(input.text || "").trim().slice(0, 200);
        if (!text) return sendJson(res, { error: "text required" }, 400);
        const item = { id: items.length + 1, text };
        items.push(item);
        return sendJson(res, item, 201);
      } catch {
        return sendJson(res, { error: "invalid JSON" }, 400);
      }
    });
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, { error: "method not allowed" }, 405);
  let rel;
  try { rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1)); } catch { return sendJson(res, { error: "invalid path" }, 400); }
  const full = path.resolve(PUBLIC, rel);
  if (!full.startsWith(PUBLIC + path.sep)) return sendJson(res, { error: "forbidden" }, 403);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return sendJson(res, { error: "not found" }, 404);
  res.writeHead(200, { "content-type": TYPES[path.extname(full)] || "application/octet-stream" });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(full).pipe(res);
});

server.listen(PORT, "0.0.0.0", () => console.log("BYO fullstack app listening on port " + PORT));
`,
    },
    {
      name: "public/index.html",
      data: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeName}</title>
<link rel="stylesheet" href="styles.css" />
</head>
<body>
<main>
  <p class="eyebrow">BYO fullstack workspace</p>
  <h1>${safeName}</h1>
  <p class="lede">A real zero-dependency Node app. Edit files in the workspace, then run it locally with npm start.</p>
  <form id="itemForm">
    <label for="itemText">Add an item</label>
    <div class="row"><input id="itemText" maxlength="200" required placeholder="Something to remember" /><button type="submit">Add</button></div>
  </form>
  <ul id="items"></ul>
  <p><a href="api/health">API health</a></p>
</main>
<script src="app.js"></script>
</body>
</html>
`,
    },
    {
      name: "public/app.js",
      data: `const list = document.querySelector("#items");
const form = document.querySelector("#itemForm");
const input = document.querySelector("#itemText");

function showError(error) { list.textContent = error.message; }

async function loadItems() {
  const response = await fetch("api/items");
  const data = await response.json();
  list.textContent = "";
  for (const item of data.items || []) {
    const row = document.createElement("li");
    row.textContent = item.text;
    list.append(row);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const response = await fetch("api/items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: input.value }) });
  if (!response.ok) return showError(new Error("Could not add item"));
  input.value = "";
  await loadItems();
});

loadItems().catch(showError);
`,
    },
    {
      name: "public/styles.css",
      data: `:root{--bg:#080a10;--panel:#111622;--fg:#eef2f8;--muted:#98a2b8;--lime:#b6ff3c;--line:#283146}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 system-ui,sans-serif}main{max-width:760px;margin:auto;padding:48px 20px}.eyebrow{color:var(--lime);font:12px ui-monospace,monospace;text-transform:uppercase;letter-spacing:.14em}h1{font-size:clamp(30px,7vw,54px);line-height:1.05;margin:8px 0}.lede,label{color:var(--muted)}form{margin:28px 0;padding:18px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}.row{display:flex;gap:8px;margin-top:8px}input{flex:1;min-width:0;padding:12px;border:1px solid var(--line);border-radius:8px;background:#0a0e17;color:var(--fg);font:inherit}button,a{color:var(--lime)}button{padding:10px 16px;border:0;border-radius:8px;background:var(--lime);color:#091004;font:700 14px system-ui;cursor:pointer}li{padding:10px 0;border-bottom:1px solid var(--line)}a{display:inline-block;margin-top:12px}
`,
    },
    {
      name: "README.md",
      data: [
        `# ${name}`,
        "",
        "A real zero-dependency fullstack Node starter created in the BYO workspace.",
        "",
        "## Run locally",
        "",
        "```sh",
        "npm start",
        "# open http://localhost:3000",
        "```",
        "",
        "No npm install is required. `npm run check` checks the JavaScript syntax.",
        "",
        "## API",
        "",
        "- `GET /api/health`",
        "- `GET /api/items`",
        "- `POST /api/items` with `{ \"text\": \"...\" }`",
        "",
        "The hosted workspace preview includes a small preview API. Run this server locally for the standalone backend. Agent changes remain drafts until explicitly approved.",
        "",
      ].join("\n"),
    },
    {
      name: "AGENTS.md",
      data: "# Agent workflow\n\n- Read the current files before proposing changes.\n- Keep every agent change as a draft until the user approves it.\n- Do not overwrite files changed after a draft was created.\n- Never push, publish, mint, or send a wallet transaction automatically.\n- The hosted preview does not permit arbitrary shell commands.\n",
    },
    { name: ".gitignore", data: "node_modules/\n.env\n.DS_Store\n" },
  ];
}

function initGit(dir, branch) {
  try {
    execFileSync("git", ["init", "-b", branch], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "byo@local.invalid"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "BYO Workspace"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "Initial BYO workspace"], { cwd: dir, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function createWorkspace({ name = "My fullstack app" } = {}) {
  const cleanName = String(name || "My fullstack app").trim().slice(0, 60) || "My fullstack app";
  const workspaceId = id("ws");
  const root = workspaceDir(workspaceId);
  const project = projectDir(workspaceId);
  fs.mkdirSync(project, { recursive: true });
  for (const file of templateFiles(cleanName)) writeAtomic(path.join(project, file.name), file.data);
  const now = new Date().toISOString();
  const manifest = {
    id: workspaceId,
    name: cleanName,
    template: "byo-fullstack-v1",
    createdAt: now,
    updatedAt: now,
    branch: `byo/${workspaceId}`,
    status: "draft",
    approvalRequired: true,
    arbitraryCommands: false,
    runMode: "static preview + local npm start",
    gitInitialized: false,
  };
  manifest.gitInitialized = initGit(project, manifest.branch);
  saveManifest(manifest);
  return workspaceDetail(workspaceId);
}

function makeChange(root, filePath, operation, content, reason) {
  const { full, rel } = safePath(root, filePath);
  const exists = fs.existsSync(full);
  if (operation === "create" && exists) throw httpError(`Refusing to overwrite existing file: ${rel}`, 409);
  if (operation === "update" && !exists) throw httpError(`Cannot update missing file: ${rel}`, 404);
  const before = operation === "update" ? fs.readFileSync(full, "utf8") : null;
  return { path: rel, operation, content, reason, baseSha256: before == null ? null : sha256(before) };
}

function agentChanges(workspaceId, message, draftId) {
  const root = projectDir(workspaceId);
  const lower = message.toLowerCase();
  if (/theme|color|style/.test(lower)) {
    const current = readProjectFile(workspaceId, "public/styles.css").text;
    return [makeChange(root, "public/styles.css", "update", `${current}\n/* Agent theme draft */\n:root{--lime:#d4ff70;--panel:#151b2a}\n`, "Apply a brighter lime/violet workspace theme")];
  }
  if (/endpoint|api|route|status/.test(lower)) {
    const current = readProjectFile(workspaceId, "server.js").text;
    if (current.includes('"/api/status"')) return [makeChange(root, `AGENT_PLAN-${draftId}.md`, "create", `# Agent plan\n\n${message}\n\nThe status endpoint already exists; no file change is needed.\n`, "Explain the existing endpoint")];
    const marker = '  if (url.pathname === "/api/health") return sendJson(res, { ok: true, service: "byo-fullstack" });';
    if (!current.includes(marker)) throw httpError("Could not find the safe insertion point; ask for a manual edit", 409);
    const addition = '  if (url.pathname === "/api/status") { return sendJson(res, { ok: true, service: "byo-fullstack", items: items.length }); }\n';
    return [makeChange(root, "server.js", "update", current.replace(marker, addition + marker), "Add a read-only GET /api/status endpoint")];
  }
  if (/contact|form|message/.test(lower)) {
    if (fs.existsSync(path.join(root, "public/contact.html")) || fs.existsSync(path.join(root, "public/contact.js"))) {
      return [makeChange(root, `AGENT_PLAN-${draftId}.md`, "create", `# Agent plan\n\n${message}\n\nA contact form draft already exists. Review the current files instead of overwriting them.\n`, "Explain the existing contact-form draft")];
    }
    const contact = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Contact</title><link rel="stylesheet" href="styles.css" /></head><body><main><h1>Contact draft</h1><form id="contactForm"><label for="message">Message</label><div class="row"><input id="message" maxlength="500" required /><button type="submit">Send draft</button></div></form><p id="result"></p></main><script src="contact.js"></script></body></html>\n`;
    const contactJs = `const form = document.querySelector("#contactForm");\nconst result = document.querySelector("#result");\nform.addEventListener("submit", (event) => { event.preventDefault(); result.textContent = "Draft only — connect a real backend endpoint before sending."; });\n`;
    const changes = [
      makeChange(root, "public/contact.html", "create", contact, "Create a mobile contact-form draft"),
      makeChange(root, "public/contact.js", "create", contactJs, "Keep the form explicitly in draft mode"),
    ];
    const index = readProjectFile(workspaceId, "public/index.html").text;
    const healthLink = '<p><a href="api/health">API health</a></p>';
    if (index.includes(healthLink) && !index.includes('href="contact.html"')) {
      changes.push(makeChange(root, "public/index.html", "update", index.replace(healthLink, '<p><a href="api/health">API health</a> · <a href="contact.html">Contact draft</a></p>'), "Link the contact draft from the home page"));
    }
    return changes;
  }
  return [makeChange(root, `AGENT_PLAN-${draftId}.md`, "create", `# Agent plan\n\nRequest: ${message}\n\n1. Read the current project files.\n2. Propose the smallest safe change.\n3. Wait for explicit user approval before writing.\n`, "Create a reviewable implementation plan")];
}

export function draftAgent(workspaceId, message) {
  getWorkspace(workspaceId);
  const cleanMessage = String(message || "").trim().slice(0, 500);
  if (!cleanMessage) throw httpError("Describe the agent draft");
  const draftId = id("draft");
  const changes = agentChanges(workspaceId, cleanMessage, draftId);
  const draft = {
    id: draftId,
    workspaceId,
    message: cleanMessage,
    createdAt: new Date().toISOString(),
    status: "draft",
    requiresApproval: true,
    applied: false,
    changes,
  };
  store.writeJson(path.join(workspaceDir(workspaceId), "drafts", `${draftId}.json`), draft);
  return draft;
}

export function approveDraft(workspaceId, draftId, { approved = false } = {}) {
  if (approved !== true) throw httpError("Explicit approval is required");
  const manifest = getWorkspace(workspaceId);
  const cleanDraftId = String(draftId || "");
  if (!/^draft-[a-zA-Z0-9_-]+$/.test(cleanDraftId)) throw httpError("Invalid draft id");
  const file = path.join(workspaceDir(workspaceId), "drafts", `${cleanDraftId}.json`);
  const draft = store.readJson(file);
  if (!draft || draft.workspaceId !== workspaceId || !Array.isArray(draft.changes)) throw httpError("Draft not found", 404);
  if (draft.applied) throw httpError("Draft was already applied", 409);
  for (const change of draft.changes) {
    if (!change || !["create", "update"].includes(change.operation) || typeof change.content !== "string") {
      throw httpError("Draft contains an invalid change", 409);
    }
  }
  const root = projectDir(workspaceId);
  // Preflight every path and hash before writing any file.
  for (const change of draft.changes) {
    const { full, rel } = safePath(root, change.path);
    if (change.operation === "create" && fs.existsSync(full)) throw httpError(`Refusing to overwrite ${rel}`, 409);
    if (change.operation === "update") {
      if (!fs.existsSync(full)) throw httpError(`File changed or was removed: ${rel}`, 409);
      if (sha256(fs.readFileSync(full, "utf8")) !== change.baseSha256) throw httpError(`File changed since this draft: ${rel}. Generate a new draft.`, 409);
    }
  }
  for (const change of draft.changes) {
    const { full } = safePath(root, change.path);
    writeAtomic(full, change.content);
  }
  const now = new Date().toISOString();
  draft.status = "applied-local-draft";
  draft.applied = true;
  draft.approved = true;
  draft.approvedAt = now;
  draft.published = false;
  store.writeJson(file, draft);
  manifest.updatedAt = now;
  manifest.lastApproval = { draftId: draft.id, approvedAt: now, published: false };
  saveManifest(manifest);
  return { workspaceId, draftId: draft.id, status: "applied-local-draft", published: false, branch: manifest.branch, files: draft.changes.map((change) => change.path) };
}

function commandError(error) {
  const output = `${error.stdout || ""}${error.stderr || ""}`.trim() || error.message;
  throw httpError(output || "Command failed", 400);
}

export async function runWorkspaceCommand(workspaceId, command) {
  getWorkspace(workspaceId);
  if (!["check", "status", "diff"].includes(command)) throw httpError("Choose check, status, or diff");
  const cwd = projectDir(workspaceId);
  // Keep Git away from user/global diff drivers. These commands never invoke
  // a shell and the command name itself is allowlisted above.
  const env = { PATH: process.env.PATH || "", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1" };
  const options = { cwd, env, timeout: 5000, maxBuffer: 200_000, encoding: "utf8" };
  try {
    if (command === "check") {
      const files = listFiles(workspaceId)
        .map((file) => file.path)
        .filter((file) => /\.(?:js|mjs|cjs)$/.test(file))
        .slice(0, 50);
      const output = [];
      for (const file of files) {
        const result = await execFileAsync(process.execPath, ["--check", file], options);
        output.push(`${file}: OK${result.stdout ? `\n${result.stdout}` : ""}`);
      }
      return { command, output: output.length ? output.join("\n") : "No JavaScript files to check", safe: true };
    }
    if (command === "status") {
      const result = await execFileAsync("git", ["--no-pager", "status", "--short", "--branch"], options);
      return { command, output: result.stdout, safe: true };
    }
    const result = await execFileAsync("git", ["--no-pager", "diff", "--no-ext-diff", "--no-textconv", "--", "."], options);
    return { command, output: result.stdout || "No uncommitted changes", safe: true };
  } catch (error) {
    commandError(error);
  }
}

export function previewApi(workspaceId, method, route, body = {}) {
  getWorkspace(workspaceId);
  if (route === "api/health" && method === "GET") return { status: 200, body: { ok: true, service: "workspace-preview-api" } };
  if (route === "api/status" && method === "GET") {
    const data = store.readJson(path.join(workspaceDir(workspaceId), "preview-items.json"), { items: [] });
    return { status: 200, body: { ok: true, service: "workspace-preview-api", items: (data.items || []).length } };
  }
  if (route !== "api/items") throw httpError("Preview API route not found", 404);
  const file = path.join(workspaceDir(workspaceId), "preview-items.json");
  const data = store.readJson(file, { items: [{ id: 1, text: "Welcome to your BYO fullstack app" }] });
  if (!Array.isArray(data.items)) data.items = [];
  if (method === "GET") return { status: 200, body: { items: data.items } };
  if (method === "POST") {
    const text = String(body.text || "").trim().slice(0, 200);
    if (!text) throw httpError("text required");
    const item = { id: data.items.length + 1, text };
    data.items.push(item);
    store.writeJson(file, data);
    return { status: 201, body: item };
  }
  throw httpError("method not allowed", 405);
}

export function previewFile(workspaceId, filePath) {
  getWorkspace(workspaceId);
  const root = path.join(projectDir(workspaceId), "public");
  const { full, rel } = safePath(root, filePath || "index.html", { publicRoot: true });
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw httpError("Preview file not found", 404);
  if (fs.statSync(full).size > MAX_FILE_BYTES) throw httpError("Preview file is too large", 413);
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
  return { body: fs.readFileSync(full), type: types[path.extname(full)] || "text/plain; charset=utf-8", path: rel };
}

export function downloadWorkspace(workspaceId) {
  const manifest = getWorkspace(workspaceId);
  const root = projectDir(workspaceId);
  const entries = listFiles(workspaceId).map((file) => ({ name: file.path, data: fs.readFileSync(path.join(root, file.path)) }));
  entries.push({ name: "workspace.json", data: `${JSON.stringify(manifest, null, 2)}\n` });
  return zipFiles(entries);
}

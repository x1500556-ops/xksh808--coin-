/* GIRMCP + R2N builder — client
   Two systems live here:
   1. The mining layer: a canvas UNDER the entire UI that mines while you touch.
   2. The builder: repos → gitreverse specs → talk → build pack. */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const state = {
  view: "repos",
  repos: [],
  stats: null,
  scopes: new Set(), // empty = all repos
  picked: new Set(),
  plan: null,
  pack: null,
  mode: "both",
  kind: "website",
  cfgFormat: "claude",
  nft: { name: "R2N", symbol: "MENE" },
  nftConfig: null,
  nftMeta: null,
  nftRepo: null,
  coinLoading: false,
  coinLoaded: false,
  wallet: { address: null, chainId: null, available: false },
  approvedPacks: new Set(),
  wakeLock: null,
  workspaces: [],
  workspace: null,
  workspaceFile: "",
  workspaceDraft: null,
};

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

function selectKind(kind) {
  if (!KIND_GOALS[kind]) return;
  state.kind = kind;
  $$("#kindGrid button").forEach((b) => b.classList.toggle("active", b.dataset.kind === kind));
  $("#buildGoal").value = KIND_GOALS[kind];
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));
const kfmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n ?? 0));

// Storage can be unavailable in a sandboxed iframe. The simulator still works
// for the current tab when persistent storage is blocked.
const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* memory only */ } },
};

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) throw new Error(data?.error || `${res.status} ${res.statusText}`);
  return data;
}

function toast(message, kind = "ok") {
  const el = document.createElement("div");
  el.className = `toast ${kind === "err" ? "err" : ""}`;
  el.textContent = message;
  $("#toasts").append(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateX(14px)";
    el.style.transition = "all .3s";
    setTimeout(() => el.remove(), 320);
  }, 4200);
}

async function copy(text, label = "copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    // clipboard API needs a secure context; fall back to a temp input
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    toast(label);
  }
}

/* ============================================================
   1. MINING LAYER — proof-of-touch
   The coin sits beneath everything. Touching/moving the screen
   feeds it work; the HUD shows hash rate + accrued coin.
   ============================================================ */

const mine = {
  energy: 0,        // 0..1 — decays, spikes on touch
  rate: 0,          // smoothed hash rate (H/s)
  total: Number(storage.get("girmcp.mined")) || 0,
  touches: 0,
  lastSave: 0,
  particles: [],
  ripples: [],
  blocks: [],
  pointer: { x: innerWidth / 2, y: innerHeight / 2, px: 0, py: 0, down: false },
  last: performance.now(),
  dpr: Math.min(2, devicePixelRatio || 1),
};

function initMineLayer() {
  const canvas = $("#mineLayer");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function resize() {
    canvas.width = Math.floor(innerWidth * mine.dpr);
    canvas.height = Math.floor(innerHeight * mine.dpr);
    canvas.style.width = `${innerWidth}px`;
    canvas.style.height = `${innerHeight}px`;
    ctx.setTransform(mine.dpr, 0, 0, mine.dpr, 0, 0);
  }
  resize();
  addEventListener("resize", resize);

  const feed = (x, y, strength) => {
    mine.pointer.x = x;
    mine.pointer.y = y;
    mine.energy = Math.min(1, mine.energy + strength);
    if (strength >= 0.2) mine.touches += 1;
    const bump = 40 + strength * 900;
    mine.rate = Math.min(9_500_000, mine.rate + bump);
    for (let i = 0; i < Math.min(6, 2 + strength * 40); i++) {
      if (mine.particles.length > 260) break;
      mine.particles.push({
        x: x + (Math.random() - 0.5) * 22,
        y: y + (Math.random() - 0.5) * 22,
        vx: (Math.random() - 0.5) * 1.6,
        vy: -0.4 - Math.random() * 1.4,
        life: 1,
        hue: Math.random() > 0.7 ? 268 : 78,
      });
    }
    if (strength > 0.14 && mine.ripples.length < 8) {
      mine.ripples.push({ x, y, r: 6, life: 1, max: 160 + strength * 260 });
    }
  };

  addEventListener("pointerdown", (e) => {
    if (e.target?.closest?.("input, textarea, button, a, select")) return; // don't fight the UI
    feed(e.clientX, e.clientY, 0.3);
  }, { passive: true });

  addEventListener("pointermove", (e) => {
    const dx = e.clientX - (mine.pointer.px || e.clientX);
    const dy = e.clientY - (mine.pointer.py || e.clientY);
    mine.pointer.px = e.clientX;
    mine.pointer.py = e.clientY;
    const dist = Math.hypot(dx, dy);
    if (dist > 2) feed(e.clientX, e.clientY, Math.min(0.16, dist / 220));
  }, { passive: true });

  addEventListener("touchstart", (e) => {
    if (e.target?.closest?.("input, textarea, button, a, select")) return;
    const t = e.touches[0];
    if (t) feed(t.clientX, t.clientY, 0.34);
  }, { passive: true });

  // ambient baseline: the coin keeps ticking even at rest, like a chain tip
  let ambient = 0;

  function draw(now) {
    if (document.hidden) {
      // Do not draw or accrue in a background tab. The visual returns when the
      // user brings it back; there is no service-worker/background miner.
      mine.last = now;
      setTimeout(() => requestAnimationFrame(draw), 500);
      return;
    }
    const dt = Math.min(64, now - mine.last) / 1000;
    mine.last = now;
    const w = innerWidth;
    const h = innerHeight;

    mine.energy *= Math.pow(0.06, dt);
    ambient += dt;
    mine.rate *= Math.pow(0.35, dt);
    const baseRate = 120_000 + Math.sin(ambient * 1.7) * 40_000;
    const hash = baseRate + mine.rate + mine.energy * 2_600_000;
    const active = mine.energy > 0.015;
    if (active) {
      // Local simulation only: these are points, never coin, sats, or money.
      mine.total += (hash / 1e9) * dt * 0.32;
      if (now - mine.lastSave > 2000) {
        storage.set("girmcp.mined", mine.total.toFixed(9));
        mine.lastSave = now;
      }
    }

    ctx.clearRect(0, 0, w, h);

    /* deep gradient floor */
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#070810");
    g.addColorStop(0.55, "#080a10");
    g.addColorStop(1, "#05060a");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    /* grid that breathes with energy */
    const step = 56;
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(150, 200, 255, ${0.022 + mine.energy * 0.05})`;
    ctx.beginPath();
    for (let x = 0; x <= w; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();

    /* the coin — a mint dial under the app */
    const cx = w * 0.5;
    const cy = h * 0.62;
    const R = Math.min(w, h) * 0.34;
    const glow = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.5);
    glow.addColorStop(0, `rgba(182, 255, 60, ${0.05 + mine.energy * 0.1})`);
    glow.addColorStop(0.45, `rgba(162, 132, 255, ${0.03 + mine.energy * 0.05})`);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ambient * 0.06 + mine.energy * 0.6);

    // etched rings
    for (let i = 0; i < 5; i++) {
      const r = R * (0.42 + i * 0.14);
      ctx.beginPath();
      ctx.strokeStyle = i % 2 ? `rgba(182,255,60,${0.05 + mine.energy * 0.16})` : `rgba(162,132,255,${0.05 + mine.energy * 0.12})`;
      ctx.lineWidth = i === 0 ? 1.6 : 1;
      ctx.setLineDash(i % 2 ? [2, 9] : []);
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // hash ticks around the dial
    const ticks = 72;
    for (let i = 0; i < ticks; i++) {
      const a = (i / ticks) * Math.PI * 2;
      const lit = (i / ticks) < mine.energy;
      const r1 = R * 0.95;
      const r2 = r1 + (i % 6 === 0 ? 12 : 6);
      ctx.beginPath();
      ctx.strokeStyle = lit ? "rgba(182,255,60,0.8)" : `rgba(255,255,255,${0.05 + mine.energy * 0.05})`;
      ctx.lineWidth = lit ? 2 : 1;
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();

    // coin face
    ctx.save();
    ctx.translate(cx, cy);
    const face = ctx.createRadialGradient(-R * 0.2, -R * 0.3, R * 0.05, 0, 0, R * 0.44);
    face.addColorStop(0, `rgba(182,255,60,${0.16 + mine.energy * 0.2})`);
    face.addColorStop(0.7, `rgba(120,180,40,${0.05 + mine.energy * 0.08})`);
    face.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(182,255,60,${0.18 + mine.energy * 0.35})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = `rgba(230,255,210,${0.1 + mine.energy * 0.35})`;
    ctx.font = `600 ${Math.round(R * 0.16)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(state.nft.symbol || "MENE", 0, 2);
    ctx.restore();

    // ripples
    for (const rp of mine.ripples) {
      rp.life -= dt * 0.9;
      rp.r += (rp.max - rp.r) * dt * 2.4;
      ctx.beginPath();
      ctx.strokeStyle = `rgba(182,255,60,${Math.max(0, rp.life) * 0.35})`;
      ctx.lineWidth = 1.4;
      ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    mine.ripples = mine.ripples.filter((r) => r.life > 0);

    // particles fly into the coin = shares accepted
    for (const p of mine.particles) {
      const dx = cx - p.x;
      const dy = cy - p.y;
      const d = Math.hypot(dx, dy) || 1;
      p.vx += (dx / d) * dt * 14;
      p.vy += (dy / d) * dt * 14;
      p.x += p.vx;
      p.y += p.vy;
      p.life -= dt * 0.55;
      const alpha = Math.max(0, p.life);
      ctx.fillStyle = p.hue === 268 ? `rgba(162,132,255,${alpha})` : `rgba(182,255,60,${alpha})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.4 + alpha, 0, Math.PI * 2);
      ctx.fill();
      if (Math.hypot(cx - p.x, cy - p.y) < R * 0.44) p.life = 0;
    }
    mine.particles = mine.particles.filter((p) => p.life > 0);

    // HUD
    const hud = $("#miner");
    if (hud) {
      $("#minerHash").textContent = active ? `${(hash / 1e6).toFixed(2)} sim MH/s` : "idle · sim";
      $("#minerTotal").textContent = mine.total.toFixed(6);
      hud.classList.toggle("hot", active && mine.energy > 0.08);
    }
    const coinPoints = $("#coinPoints");
    if (coinPoints) {
      coinPoints.textContent = mine.total.toFixed(6);
      $("#coinRate").textContent = active ? `${(hash / 1e6).toFixed(2)} MH/s` : "idle";
      $("#coinTouches").textContent = fmt(mine.touches);
    }

    if (!reduced) requestAnimationFrame(draw);
    else setTimeout(() => requestAnimationFrame(draw), 400);
  }
  requestAnimationFrame(draw);

  $("#miner")?.addEventListener("click", () => {
    feed(innerWidth / 2, innerHeight / 2, 0.65);
    toast(`${state.nft.symbol || "MENE"} simulated work added — no real coin or earnings`);
  });
  document.addEventListener("visibilitychange", () => { mine.last = performance.now(); });
}

/* ============================================================
   2. VIEWS
   ============================================================ */

function setView(name) {
  state.view = name;
  $$(".rail-item").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  if (name === "mcp") renderMcp();
  if (name === "build") renderBuilderPane();
  if (name === "reverse") renderReversePicker();
  if (name === "coin") {
    renderWallet();
    if (!state.coinLoaded) loadCoin();
  }
  if (name === "workspace") loadWorkspaces();
}

function renderTop() {
  const s = state.stats || {};
  $("#statRepos").textContent = fmt(s.reposIndexed ?? state.repos.length);
  $("#statFiles").textContent = kfmt(s.totalFiles ?? 0);
  $("#statRoutes").textContent = fmt(s.totalEndpoints ?? 0);
  $("#statTalk").textContent = s.avgTalkability ? `${s.avgTalkability}` : "—";
  $("#endpointLabel").textContent = `${location.host}/mcp`;
  $("#syncState").textContent = s.lastSync ? `synced ${new Date(s.lastSync).toLocaleTimeString()}` : "not synced this session";
  $("#syncState").classList.toggle("ok", Boolean(s.lastSync));
}

function renderRepos() {
  const q = ($("#repoSearch").value || "").toLowerCase();
  const sort = $("#repoSort").value;
  let list = state.repos.filter((r) => !q || `${r.fullName} ${r.description}`.toLowerCase().includes(q));
  const sorters = {
    talk: (a, b) => b.talkability - a.talkability,
    pushed: (a, b) => String(b.pushedAt).localeCompare(String(a.pushedAt)),
    files: (a, b) => b.files - a.files,
    name: (a, b) => a.name.localeCompare(b.name),
  };
  list = [...list].sort(sorters[sort] || sorters.pushed);

  $("#reposEmpty").classList.toggle("hidden", state.repos.length > 0);
  $("#repoGrid").innerHTML = list
    .map(
      (r) => `
    <article class="repo-card" data-repo="${esc(r.fullName)}">
      <div class="repo-top">
        <div class="repo-name">${esc(r.name)}</div>
        ${r.private ? '<span class="chip">private</span>' : ""}
      </div>
      <p class="repo-desc">${esc(r.description || "no description")}</p>
      <div class="chips">
        <span class="chip lang">${esc(r.runtime || "?")}</span>
        ${(r.stack || []).slice(0, 2).map((s) => `<span class="chip">${esc(s)}</span>`).join("")}
        ${r.fork ? '<span class="chip fork">fork</span>' : ""}
        ${r.localPath ? '<span class="chip local">local</span>' : ""}
      </div>
      <div class="repo-metrics">
        <span><b>${fmt(r.files)}</b> files</span>
        <span><b>${fmt(r.deps)}</b> deps</span>
        <span><b>${fmt(r.endpoints)}</b> routes</span>
      </div>
      <div class="talkbar">
        <div class="talkbar-label"><span>talkability</span><span>${r.talkability}/100</span></div>
        <div class="talkbar-track"><i style="width:${r.talkability}%"></i></div>
      </div>
    </article>`,
    )
    .join("");

  $$("#repoGrid .repo-card").forEach((card) =>
    card.addEventListener("click", () => {
      openReverse(card.dataset.repo);
      setView("reverse");
    }),
  );
}

async function loadAll() {
  const [repos, stats] = await Promise.all([api("/api/repos"), api("/api/stats")]);
  state.repos = repos.repos;
  state.stats = stats;
  renderTop();
  renderRepos();
  renderScope();
  renderBuilderPane();
  renderReversePicker();
}

/* ---------------- sync ---------------- */

let syncPoll = null;

async function syncRepos(force = false) {
  const btn = $("#syncBtn");
  btn.disabled = true;
  btn.textContent = "syncing…";
  $("#syncBanner").classList.remove("hidden");
  $("#syncText").textContent = "discovering repos from GitHub…";
  try {
    const res = await api("/api/sync", { method: "POST", body: { force } });
    if (res.job) pollJob(res.job.id);
    else setTimeout(() => loadAll(), 2000);
  } catch (err) {
    toast(err.message, "err");
    btn.disabled = false;
    btn.textContent = "Sync repos";
    $("#syncBanner").classList.add("hidden");
  }
}

function pollJob(id) {
  clearInterval(syncPoll);
  syncPoll = setInterval(async () => {
    try {
      const job = await api(`/api/jobs/${id}`);
      const pct = job.total ? Math.round((job.done / job.total) * 100) : 5;
      $("#syncBar").style.width = `${pct}%`;
      $("#syncText").textContent = job.current || job.status;
      $("#syncCount").textContent = `${job.done}/${job.total} · ${job.failed} failed`;
      if (job.status !== "running") {
        clearInterval(syncPoll);
        $("#syncBtn").disabled = false;
        $("#syncBtn").textContent = "Sync repos";
        $("#syncText").textContent = `gitreverse complete — ${job.done - job.failed} repos indexed`;
        setTimeout(() => $("#syncBanner").classList.add("hidden"), 4000);
        await loadAll();
        toast(`${job.done - job.failed} repos reverse-engineered`);
        if (job.errors?.length) toast(`${job.errors.length} failed: ${job.errors[0].repo}`, "err");
      }
    } catch {
      clearInterval(syncPoll);
    }
  }, 900);
}

/* ---------------- talk ---------------- */

function renderScope() {
  const top = [...state.repos].sort((a, b) => b.talkability - a.talkability).slice(0, 14);
  $("#talkScope").innerHTML = [
    `<button class="scope-chip all ${state.scopes.size ? "" : "on"}" data-all="1">all ${state.repos.length} repos</button>`,
    ...top.map(
      (r) => `<button class="scope-chip ${state.scopes.has(r.fullName) ? "on" : ""}" data-scope="${esc(r.fullName)}">${esc(r.name)}</button>`,
    ),
  ].join("");
  $$("#talkScope .scope-chip").forEach((chip) =>
    chip.addEventListener("click", () => {
      if (chip.dataset.all) state.scopes.clear();
      else {
        const key = chip.dataset.scope;
        state.scopes.has(key) ? state.scopes.delete(key) : state.scopes.add(key);
      }
      renderScope();
    }),
  );
}

function mdToHtml(src) {
  const lines = esc(src).split("\n");
  const out = [];
  let inCode = false;
  let inList = false;
  let table = null;

  const inline = (t) =>
    t
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|\s)\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");

  const flushList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };
  const flushTable = () => {
    if (!table) return;
    const [head, ...rows] = table;
    out.push("<table><thead><tr>" + head.map((c) => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>");
    for (const row of rows) out.push("<tr>" + row.map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>");
    out.push("</tbody></table>");
    table = null;
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      flushList();
      flushTable();
      out.push(inCode ? "</pre>" : "<pre>");
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(line);
      continue;
    }
    if (/^\|.*\|$/.test(line.trim())) {
      const cells = line.trim().slice(1, -1).split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      table = table || [];
      table.push(cells);
      continue;
    }
    flushTable();
    if (/^\s*[-*]\s+/.test(line)) {
      if (!inList) {
        out.push("<ul class=\"msg-list\">");
        inList = true;
      }
      out.push(`<li>${inline(line.replace(/^\s*[-*]\s+/, ""))}</li>`);
      continue;
    }
    flushList();
    if (/^#{1,4}\s/.test(line)) {
      out.push(`<p><strong>${inline(line.replace(/^#{1,4}\s+/, ""))}</strong></p>`);
      continue;
    }
    if (!line.trim()) {
      out.push("");
      continue;
    }
    out.push(`<p>${inline(line)}</p>`);
  }
  flushList();
  flushTable();
  if (inCode) out.push("</pre>");
  return out.join("\n").replace(/<p>\s*<\/p>/g, "");
}

function addMsg(role, html, citations = []) {
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  el.innerHTML = `
    <div class="msg-avatar">${role === "user" ? "you" : "gir"}</div>
    <div class="msg-body">
      ${html}
      ${
        citations.length
          ? `<div class="citations">${citations
              .slice(0, 12)
              .map((c) => `<span class="cite" data-repo="${esc(c.repo)}" data-path="${esc(c.path || "")}" title="${esc(c.note || "")}">${esc(c.repo.split("/")[1])} · ${esc((c.path || "").split("/").slice(-1)[0] || c.note || "")}</span>`)
              .join("")}</div>`
          : ""
      }
    </div>`;
  $("#chatLog").append(el);
  el.querySelectorAll(".cite").forEach((c) =>
    c.addEventListener("click", () => openFile(c.dataset.repo, c.dataset.path)),
  );
  $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
  return el;
}

async function ask(message) {
  if (!message.trim()) return;
  addMsg("user", `<p>${esc(message)}</p>`);
  const typing = addMsg("assistant", `<span class="typing"><i></i><i></i><i></i></span>`);
  try {
    const res = await api("/api/chat", {
      method: "POST",
      body: { message, repos: [...state.scopes] },
    });
    typing.remove();
    addMsg("assistant", mdToHtml(res.answer), res.citations || []);
    if (res.suggestions?.length) {
      $("#suggest").innerHTML = res.suggestions.map((s) => `<button class="sug">${esc(s)}</button>`).join("");
      $$("#suggest .sug").forEach((b) => b.addEventListener("click", () => ask(b.textContent)));
    }
  } catch (err) {
    typing.remove();
    addMsg("assistant", `<p><strong>Error:</strong> ${esc(err.message)}</p>`);
  }
}

/* ---------------- reverse ---------------- */

function renderReversePicker() {
  const sel = $("#reversePick");
  const current = sel.value;
  sel.innerHTML = state.repos
    .map((r) => `<option value="${esc(r.fullName)}">${esc(r.fullName)}</option>`)
    .join("");
  if (current && state.repos.some((r) => r.fullName === current)) sel.value = current;
}

async function openReverse(fullName) {
  if (!fullName) return;
  const [owner, name] = fullName.split("/");
  const sel = $("#reversePick");
  if ([...sel.options].some((o) => o.value === fullName)) sel.value = fullName;
  $("#reverseMain").innerHTML = `<div class="empty"><h3>loading spec…</h3></div>`;
  try {
    const spec = await api(`/api/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
    renderSpec(spec);
  } catch (err) {
    $("#reverseMain").innerHTML = `<div class="empty"><h3>could not load</h3><p>${esc(err.message)}</p></div>`;
  }
}

function renderSpec(spec) {
  state.spec = spec;
  const layers = spec.architecture?.layers || [];
  const routes = spec.apiSurface || [];
  const deps = spec.dependencies || [];

  $("#reverseMain").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h3>${esc(spec.fullName)}</h3>
        <span class="dim">${spec.ref} · indexed ${new Date(spec.indexedAt).toLocaleString()}</span>
      </div>
      <p class="lede" style="margin-bottom:16px">${esc(spec.summary)}</p>
      <div class="metric-row">
        <div class="metric"><b>${fmt(spec.tree.fileCount)}</b><span>files</span></div>
        <div class="metric"><b>${fmt(spec.tree.codeFiles)}</b><span>code files</span></div>
        <div class="metric"><b>${fmt(routes.length)}</b><span>endpoints</span></div>
        <div class="metric"><b>${spec.talkability}</b><span>talk score</span></div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h3>Architecture</h3><span class="dim">depth ${spec.architecture?.depth ?? 0}</span></div>
      <div class="layer-flow">
        ${
          layers.length
            ? layers.map((l) => `<span class="layer">${esc(l.layer)}<small>${esc(l.dirs.join(" / "))}</small></span>`).join('<span class="arrow">→</span>')
            : '<span class="dim">no layered structure detected</span>'
        }
      </div>
      ${
        spec.architecture?.flows?.length
          ? `<div style="margin-top:14px" class="kv">${spec.architecture.flows
              .map((f) => `<dt>flow</dt><dd>${esc(f.name)} <span class="dim">${esc((f.evidence || []).slice(0, 2).join(" · "))}</span></dd>`)
              .join("")}</div>`
          : ""
      }
    </div>

    <div class="panel">
      <div class="panel-head"><h3>API surface</h3><span class="dim">${routes.length} detected</span></div>
      ${
        routes.length
          ? `<table class="route-table"><thead><tr><th>method</th><th>path</th><th>file</th></tr></thead><tbody>
            ${routes
              .slice(0, 60)
              .map(
                (r) =>
                  `<tr data-file="${esc(r.file)}"><td>${esc(r.method)}</td><td class="path">${esc(r.path)}</td><td>${esc(r.file)}</td></tr>`,
              )
              .join("")}
          </tbody></table>`
          : `<p class="dim">No HTTP routes found in the sampled files. ${spec.entrypoints?.length ? `Start at ${spec.entrypoints.slice(0, 3).map((p) => `<code>${esc(p)}</code>`).join(", ")}.` : ""}</p>`
      }
    </div>

    <div class="panel">
      <div class="panel-head"><h3>Dependencies</h3><span class="dim">${deps.length} total</span></div>
      <div class="pill-list">${deps.slice(0, 40).map((d) => `<span class="pill">${esc(d.name)} <span class="dim">${esc(d.version)}</span></span>`).join("") || '<span class="dim">none detected</span>'}</div>
    </div>

    <div class="panel">
      <div class="panel-head"><h3>Run it</h3><span class="dim">${(spec.commands || []).length} commands</span></div>
      ${
        (spec.commands || []).length
          ? `<div class="kv">${spec.commands
              .slice(0, 14)
              .map((c) => `<dt>${esc(c.source.split("/").pop())}</dt><dd><code>${esc(c.command)}</code></dd>`)
              .join("")}</div>`
          : '<p class="dim">No declared scripts.</p>'
      }
      ${
        (spec.envVars || []).length
          ? `<div style="margin-top:14px"><div class="panel-head"><h3>Env</h3></div><div class="pill-list">${spec.envVars
              .slice(0, 30)
              .map((v) => `<span class="pill">${esc(v)}</span>`)
              .join("")}</div></div>`
          : ""
      }
    </div>

    <div class="panel">
      <div class="panel-head"><h3>Risks</h3><span class="dim">${(spec.risks || []).length} flags</span></div>
      ${(spec.risks || []).map((r) => `<div class="risk"><span class="lvl ${esc(r.level)}">${esc(r.level)}</span><span>${esc(r.issue)}</span></div>`).join("") || '<p class="dim">clean — readme, tests, CI and license all present</p>'}
    </div>
  `;

  $$("#reverseMain .route-table tr[data-file]").forEach((row) =>
    row.addEventListener("click", () => openFile(spec.fullName, row.dataset.file)),
  );

  const [owner, name] = spec.fullName.split("/");
  $("#reverseSide").innerHTML = `
    <div class="panel">
      <div class="panel-head"><h3>Repo card</h3><span class="dim">svg</span></div>
      <img class="card-preview" src="/api/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/card.svg" alt="repo card" />
      <button class="btn ghost small" id="dlCard" style="margin-top:10px">open card</button>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Talk to it</h3></div>
      <div class="pill-list" style="margin-bottom:10px"><span class="pill">${esc(spec.stack.runtime)}</span>${(spec.stack.labels || []).slice(0, 4).map((l) => `<span class="pill">${esc(l)}</span>`).join("")}</div>
      <button class="btn primary wide" id="specTalk">Ask about ${esc(spec.name)}</button>
      <button class="btn ghost wide" id="specBuild">Build from ${esc(spec.name)}</button>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Entrypoints</h3></div>
      <div class="tree">${(spec.entrypoints || []).map((p) => `<div data-file="${esc(p)}">${esc(p)}</div>`).join("") || '<span class="dim">none</span>'}</div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Files</h3><span class="dim">${spec.tree.paths.length}</span></div>
      <div class="tree">${spec.tree.paths
        .filter((p) => /^(src|app|lib|server|public|config|contracts)\//.test(p))
        .slice(0, 120)
        .map((p) => `<div data-file="${esc(p)}">${esc(p)}</div>`)
        .join("")}</div>
    </div>
  `;

  $$("#reverseSide [data-file]").forEach((el) =>
    el.addEventListener("click", () => openFile(spec.fullName, el.dataset.file)),
  );
  $("#dlCard")?.addEventListener("click", () => window.open(`/api/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/card.svg`, "_blank"));
  $("#specTalk")?.addEventListener("click", () => {
    state.scopes.clear();
    state.scopes.add(spec.fullName);
    renderScope();
    setView("talk");
    ask(`what is ${spec.name} actually doing?`);
  });
  $("#specBuild")?.addEventListener("click", () => {
    state.picked.clear();
    state.picked.add(spec.fullName);
    setView("build");
    renderBuilderPane();
  });
}

async function openFile(fullName, filePath) {
  if (!filePath) return;
  const [owner, name] = fullName.split("/");
  $("#modalTitle").textContent = `${fullName}/${filePath}`;
  $("#modalBody").textContent = "loading…";
  $("#modal").classList.remove("hidden");
  try {
    const res = await api(`/api/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/file?path=${encodeURIComponent(filePath)}`);
    $("#modalBody").textContent = res.text + (res.truncated ? "\n\n… truncated" : "");
  } catch (err) {
    $("#modalBody").textContent = `error: ${err.message}`;
  }
}

/* ---------------- build ---------------- */

function renderBuilderPane() {
  const q = ($("#buildSearch").value || "").toLowerCase();
  const list = state.repos
    .filter((r) => !q || `${r.fullName} ${r.description}`.toLowerCase().includes(q))
    .sort((a, b) => b.talkability - a.talkability)
    .slice(0, 80);
  $("#buildList").innerHTML = list
    .map(
      (r) => `
    <label class="pick-row ${state.picked.has(r.fullName) ? "on" : ""}" data-repo="${esc(r.fullName)}">
      <input type="checkbox" ${state.picked.has(r.fullName) ? "checked" : ""} />
      <span>${esc(r.name)}</span>
      <span class="meta">${esc(r.runtime || "?")} · ${r.talkability}</span>
    </label>`,
    )
    .join("");
  $$("#buildList .pick-row").forEach((row) => {
    row.addEventListener("click", (e) => {
      e.preventDefault();
      const key = row.dataset.repo;
      state.picked.has(key) ? state.picked.delete(key) : state.picked.add(key);
      renderBuilderPane();
    });
  });
  $("#pickedCount").textContent = `${state.picked.size} picked`;
}

function renderPlan(plan) {
  const est = plan.estimate;
  $("#builderOut").innerHTML = `
    <div class="est">
      <div><b>${est.totalHours}h</b><br /><span>estimate · ${est.sizeBand}</span></div>
      <div><b>${plan.repos.length}</b><br /><span>sources</span></div>
      <div><b>${plan.phases.length}</b><br /><span>phases</span></div>
      <div><b>${plan.reuse.length}</b><br /><span>reusable files</span></div>
      <div style="margin-left:auto"><button class="btn primary" id="genPack">Generate draft pack →</button></div>
    </div>
    ${plan.phases
      .map(
        (ph) => `
      <div class="phase">
        <div class="phase-head"><h4>${esc(ph.name)}</h4><span class="hrs">${ph.estHours}h</span></div>
        <p class="phase-intent">${esc(ph.intent)}</p>
        ${ph.steps
          .map(
            (s, i) => `<div class="step-item"><span class="step-num">${String(i + 1).padStart(2, "0")}</span>
              <div class="step-body"><b>${esc(s.title)}</b><span>${esc(s.detail || "")}</span></div></div>`,
          )
          .join("")}
      </div>`,
      )
      .join("")}
    <div class="panel">
      <div class="panel-head"><h3>Reuse list</h3><span class="dim">${plan.reuse.length} candidates</span></div>
      <div class="filegrid">${plan.reuse
        .slice(0, 24)
        .map((r) => `<div class="fileitem" data-repo="${esc(r.repo)}" data-path="${esc(r.path)}"><span>${esc(r.path.split("/").slice(-1)[0])}</span><span>${esc(r.repo.split("/")[1])}</span></div>`)
        .join("")}</div>
    </div>
    <div class="panel">
      <div class="panel-head"><h3>Integrations & risks</h3></div>
      <div class="kv">${plan.integrations.map((i) => `<dt>${esc(i.kind)}</dt><dd>${esc(i.detail)} <span class="dim">→ ${esc(i.next)}</span></dd>`).join("") || '<dt>—</dt><dd class="dim">nothing to integrate yet</dd>'}</div>
      <div style="margin-top:14px">${plan.risks
        .slice(0, 8)
        .map((r) => `<div class="risk"><span class="lvl ${esc(r.level)}">${esc(r.level)}</span><span>${esc(r.repo.split("/")[1])}: ${esc(r.issue)}</span></div>`)
        .join("")}</div>
    </div>`;

  $$("#builderOut .fileitem").forEach((el) =>
    el.addEventListener("click", () => openFile(el.dataset.repo, el.dataset.path)),
  );
  $("#genPack").addEventListener("click", () => generatePack(plan.id));
}

async function generatePack(planId) {
  const btn = $("#genPack");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "building draft…";
  }
  try {
    const pack = await api("/api/r2n/build", { method: "POST", body: { planId, mode: state.mode } });
    state.pack = pack;
    $("#builderOut").insertAdjacentHTML(
      "afterbegin",
      `<div class="panel pack-panel">
        <div class="panel-head"><h3>Draft pack · ${esc(pack.packId)}</h3><span class="dim">${(pack.totalBytes / 1024).toFixed(1)} KB · ${pack.files.length} files</span></div>
        <div class="pack-status" data-pack-id="${esc(pack.packId)}"><span>DRAFT · not published · approval required</span><button class="btn ghost small approve-pack" data-pack-id="${esc(pack.packId)}">Approve draft</button></div>
        <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">
          <a class="btn primary" href="${esc(pack.downloadUrl)}">download .zip</a>
          <a class="btn ghost" target="_blank" rel="noreferrer" href="${esc(pack.previewUrl)}">preview app shell</a>
        </div>
        <p class="fine-print">Approval records your review locally. It does not push, publish, mint, or send a wallet transaction.</p>
        <div class="filegrid pack-files">${pack.files.map((f) => `<div class="fileitem" data-file="${esc(f.name)}"><span>${esc(f.name)}</span><span>${(f.bytes / 1024).toFixed(1)}k</span></div>`).join("")}</div>
      </div>`,
    );
    $$("#builderOut .pack-files .fileitem").forEach((el) =>
      el.addEventListener("click", async () => {
        const res = await fetch(`/api/r2n/pack/${pack.packId}/file/${el.dataset.file}`);
        $("#modalTitle").textContent = `${pack.packId}/${el.dataset.file}`;
        $("#modalBody").textContent = await res.text();
        $("#modal").classList.remove("hidden");
      }),
    );
    $$("#builderOut .approve-pack").forEach((b) => b.addEventListener("click", () => approveDraft(pack.packId, b)));
    toast("draft pack generated — approval required");
  } catch (err) {
    toast(err.message, "err");
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Generate draft pack →";
    }
  }
}

async function approveDraft(packId, btn) {
  btn.disabled = true;
  try {
    const approval = await api("/api/r2n/approve", { method: "POST", body: { packId, approved: true } });
    state.approvedPacks.add(packId);
    const status = $$(".pack-status").find((el) => el.dataset.packId === packId);
    if (status) {
      status.classList.add("pack-approved");
      status.innerHTML = `<span>APPROVED LOCALLY · ${esc(approval.approvedAt)} · not published</span>`;
    }
    btn.remove();
    toast("Draft approved locally — nothing was pushed, published, or minted");
  } catch (err) {
    toast(err.message, "err");
    btn.disabled = false;
  }
}

async function makePlan() {
  const goal = $("#buildGoal").value.trim();
  const name = $("#buildName").value.trim();
  const repos = state.picked.size ? [...state.picked] : state.repos.slice(0, 4).map((r) => r.fullName);
  if (!repos.length) return toast("pick at least one source repo", "err");
  const btn = $("#planBtn");
  btn.disabled = true;
  btn.textContent = "planning…";
  try {
    const plan = await api("/api/r2n/plan", { method: "POST", body: { repos, goal, name: name || undefined, mode: state.mode, kind: state.kind } });
    state.plan = plan;
    $$(".step-tab").forEach((t) => t.classList.toggle("active", t.dataset.step === "3"));
    renderPlan(plan);
    toast(`plan ready — ${plan.estimate.totalHours}h across ${plan.phases.length} phases`);
  } catch (err) {
    toast(err.message, "err");
  } finally {
    btn.disabled = false;
    btn.textContent = "Build it — one tap →";
  }
}

/* ---------------- mcp ---------------- */

async function renderMcp() {
  const base = location.origin;
  const specs = state.repos;
  $("#mcpEndpoints").innerHTML = `
    <div class="endpoint-card">
      <h4>Collection endpoint</h4>
      <p>All repos, every tool. Add <code>?repo=owner/name</code> to scope.</p>
      <code>${esc(base)}/mcp</code>
      <button class="btn ghost small" data-copy="${esc(base)}/mcp">copy</button>
    </div>
    <div class="endpoint-card">
      <h4>Scoped endpoint</h4>
      <p>One repo, so an agent cannot wander off.</p>
      <code>${esc(base)}/mcp?repo=${esc(specs[0]?.fullName || "owner/name")}</code>
      <button class="btn ghost small" data-copy="${esc(base)}/mcp?repo=${esc(specs[0]?.fullName || "")}">copy</button>
    </div>
    <div class="endpoint-card">
      <h4>Hosted GitMCP</h4>
      <p>Public-repo alternative, rate limited.</p>
      <code>https://gitmcp.io/${esc(specs[0]?.fullName || "owner/name")}</code>
      <button class="btn ghost small" data-copy="https://gitmcp.io/${esc(specs[0]?.fullName || "")}">copy</button>
    </div>`;

  $$("#mcpEndpoints [data-copy]").forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy, "endpoint copied")));

  try {
    const tools = await api("/api/mcp/tools");
    $("#toolTable").innerHTML = (tools.tools || [])
      .map((t) => `<div class="tool-row"><code>${esc(t)}</code><span>${esc(toolBlurb(t))}</span></div>`)
      .join("");
  } catch {
    $("#toolTable").innerHTML = '<div class="tool-row"><span class="dim">could not load tools</span></div>';
  }

  $("#perRepoCount").textContent = `${specs.length} repos`;
  $("#perRepoList").innerHTML = specs
    .map(
      (r) => `<div class="per-row" data-copy="${esc(base)}/mcp?repo=${esc(r.fullName)}"><span>${esc(r.name)}</span><em>talk ${r.talkability}</em></div>`,
    )
    .join("");
  $$("#perRepoList .per-row").forEach((row) => row.addEventListener("click", () => copy(row.dataset.copy, `${row.querySelector("span").textContent} endpoint copied`)));

  await renderConfig();
}

const TOOL_BLURBS = {
  list_repos: "every indexed repo + talkability score",
  repo_overview: "stack, entrypoints, risks for one repo",
  gitreverse: "full reverse-engineered spec",
  search_code: "paths, endpoints, deps, commands across repos",
  read_file: "exact file contents",
  r2n_plan: "phased Repo → Next plan",
  r2n_build: "downloadable draft starter pack",
  r2n_approve: "record local approval only — never publish/mint",
  nft_metadata: "ERC-721 metadata with provenance hash",
  nft_mint_config: "drop-in mint config for this dapp",
  sync_repos: "discover + re-index repos",
  ask_repos: "natural-language answer with citations",
};
const toolBlurb = (t) => TOOL_BLURBS[t] || "";

async function renderConfig() {
  const fmtKey = state.cfgFormat;
  try {
    const cfg = await api(`/api/mcp/config?format=${encodeURIComponent(fmtKey)}`);
    $("#cfgCode").textContent = JSON.stringify(cfg, null, 2);
  } catch (err) {
    $("#cfgCode").textContent = `error: ${err.message}`;
  }
}

/* ---------------- browser project workspace ---------------- */

function renderWorkspaceEmpty() {
  $("#workspaceStatus").textContent = "Create a workspace or choose an existing one.";
  $("#workspaceFiles").innerHTML = '<span class="dim">No workspace open</span>';
  $("#workspaceFileCount").textContent = "";
  $("#workspaceFilePath").textContent = "Select a file";
  $("#workspaceEditor").value = "";
  $("#workspaceEditor").disabled = true;
  $("#workspaceSave").disabled = true;
  $("#workspacePreviewFrame").removeAttribute("src");
  $("#workspacePreviewLink").href = "#";
  $("#workspaceRefreshPreview").disabled = true;
  $("#workspaceDownload").href = "#";
  $("#workspaceDraft").innerHTML = "";
}

async function loadWorkspaces(preferredId = null) {
  const select = $("#workspaceSelect");
  try {
    const res = await api("/api/workspaces");
    state.workspaces = res.workspaces || [];
    const current = preferredId || state.workspace?.id || select.value;
    select.innerHTML = state.workspaces.length
      ? state.workspaces.map((ws) => `<option value="${esc(ws.id)}">${esc(ws.name)} · ${esc(ws.branch)}</option>`).join("")
      : '<option value="">no workspaces yet</option>';
    if (!state.workspaces.length) {
      state.workspace = null;
      renderWorkspaceEmpty();
      return;
    }
    const id = state.workspaces.some((ws) => ws.id === current) ? current : state.workspaces[0].id;
    select.value = id;
    await openWorkspace(id);
  } catch (err) {
    $("#workspaceStatus").textContent = `Could not load workspaces: ${err.message}`;
  }
}

async function createWorkspace() {
  const btn = $("#workspaceCreate");
  const name = $("#workspaceName").value.trim() || "My fullstack app";
  btn.disabled = true;
  try {
    const ws = await api("/api/workspaces", { method: "POST", body: { name } });
    state.workspace = ws;
    $("#workspaceName").value = "";
    await loadWorkspaces(ws.id);
    toast(`workspace created — ${ws.files.length} real project files`);
  } catch (err) {
    toast(err.message, "err");
  } finally {
    btn.disabled = false;
  }
}

async function openWorkspace(workspaceId, preferredFile = null) {
  if (!workspaceId) return;
  try {
    const ws = await api(`/api/workspaces/${encodeURIComponent(workspaceId)}`);
    state.workspace = ws;
    state.workspaceDraft = null;
    $("#workspaceSelect").value = ws.id;
    $("#workspaceDraft").innerHTML = "";
    renderWorkspace();
    const file = preferredFile || (ws.files.some((f) => f.path === "public/index.html") ? "public/index.html" : ws.files[0]?.path);
    if (file) await readWorkspaceFile(file);
  } catch (err) {
    $("#workspaceStatus").textContent = `Could not open workspace: ${err.message}`;
  }
}

function renderWorkspace() {
  const ws = state.workspace;
  if (!ws) return renderWorkspaceEmpty();
  $("#workspaceStatus").textContent = `${ws.name} · ${ws.branch} · ${ws.gitInitialized ? "git ready" : "git unavailable"} · agent drafts require approval`;
  $("#workspaceFileCount").textContent = `${ws.files.length} files`;
  $("#workspaceFiles").innerHTML = ws.files.length
    ? ws.files.map((file) => `<button class="workspace-file" data-path="${esc(file.path)}"><span>${esc(file.path)}</span><small>${(file.bytes / 1024).toFixed(1)}k</small></button>`).join("")
    : '<span class="dim">No files</span>';
  $$("#workspaceFiles .workspace-file").forEach((button) => button.addEventListener("click", () => readWorkspaceFile(button.dataset.path)));
  const base = `/api/workspaces/${encodeURIComponent(ws.id)}`;
  $("#workspaceDownload").href = `${base}/download`;
  const preview = `${base}/preview/`;
  $("#workspacePreviewFrame").src = preview;
  $("#workspacePreviewLink").href = preview;
  $("#workspaceRefreshPreview").disabled = false;
  $("#workspaceFilePath").textContent = "Select a file";
  $("#workspaceEditor").value = "";
  $("#workspaceEditor").disabled = true;
  $("#workspaceSave").disabled = true;
}

async function readWorkspaceFile(filePath) {
  if (!state.workspace || !filePath) return;
  try {
    const file = await api(`/api/workspaces/${encodeURIComponent(state.workspace.id)}/file?path=${encodeURIComponent(filePath)}`);
    state.workspaceFile = file.path;
    $("#workspaceFilePath").textContent = file.path;
    $("#workspaceEditor").value = file.text;
    $("#workspaceEditor").disabled = false;
    $("#workspaceSave").disabled = false;
    $$("#workspaceFiles .workspace-file").forEach((button) => button.classList.toggle("active", button.dataset.path === file.path));
  } catch (err) {
    toast(err.message, "err");
  }
}

async function saveWorkspaceFile() {
  if (!state.workspace || !state.workspaceFile) return;
  const btn = $("#workspaceSave");
  btn.disabled = true;
  try {
    await api(`/api/workspaces/${encodeURIComponent(state.workspace.id)}/file`, {
      method: "POST",
      body: { path: state.workspaceFile, content: $("#workspaceEditor").value },
    });
    toast(`${state.workspaceFile} saved locally`);
    refreshWorkspacePreview();
  } catch (err) {
    toast(err.message, "err");
  } finally {
    btn.disabled = false;
  }
}

function refreshWorkspacePreview() {
  if (!state.workspace) return;
  const preview = `/api/workspaces/${encodeURIComponent(state.workspace.id)}/preview/`;
  $("#workspacePreviewFrame").src = `${preview}?v=${Date.now()}`;
  $("#workspacePreviewLink").href = preview;
}

async function createWorkspaceFile() {
  if (!state.workspace) return toast("open a workspace first", "err");
  const input = $("#workspaceNewPath");
  const filePath = input.value.trim();
  if (!filePath) return toast("enter a project file path", "err");
  const btn = $("#workspaceNewFile");
  btn.disabled = true;
  try {
    await api(`/api/workspaces/${encodeURIComponent(state.workspace.id)}/file`, {
      method: "POST",
      body: { path: filePath, content: "", createOnly: true },
    });
    input.value = "";
    await openWorkspace(state.workspace.id, filePath);
    toast(`${filePath} created — save content when ready`);
  } catch (err) {
    toast(err.message, "err");
  } finally {
    btn.disabled = false;
  }
}

async function draftWorkspaceAgent() {
  if (!state.workspace) return toast("open a workspace first", "err");
  const message = $("#workspaceAgentInput").value.trim();
  if (!message) return toast("describe the draft first", "err");
  const btn = $("#workspaceDraftBtn");
  btn.disabled = true;
  try {
    const draft = await api(`/api/workspaces/${encodeURIComponent(state.workspace.id)}/agent/draft`, { method: "POST", body: { message } });
    state.workspaceDraft = draft;
    renderWorkspaceDraft(draft);
    toast("agent draft created — no files changed");
  } catch (err) {
    toast(err.message, "err");
  } finally {
    btn.disabled = false;
  }
}

function renderWorkspaceDraft(draft) {
  $("#workspaceDraft").innerHTML = `
    <div class="workspace-draft-card">
      <h4>DRAFT · not applied</h4>
      <p>${esc(draft.message)}</p>
      ${draft.changes.map((change, index) => `<code>${esc(change.operation)} · ${esc(change.path)}</code><p>${esc(change.reason)}</p><details><summary>review proposed content</summary><pre class="code">${esc(change.content.slice(0, 1800))}${change.content.length > 1800 ? "\n… truncated; use Review full" : ""}</pre></details><button class="btn ghost small" type="button" data-draft-change="${index}">Review full</button>`).join("")}
      <button class="btn primary wide" id="workspaceApproveDraft">Approve & apply locally</button>
      <p class="fine-print">Approval writes only these reviewed changes. It does not push, publish, mint, or send a wallet transaction. Files changed since the draft are protected.</p>
    </div>`;
  $$("#workspaceDraft [data-draft-change]").forEach((button) => button.addEventListener("click", () => {
    const change = state.workspaceDraft?.changes[Number(button.dataset.draftChange)];
    if (!change) return;
    $("#modalTitle").textContent = `${change.operation} · ${change.path}`;
    $("#modalBody").textContent = change.content;
    $("#modal").classList.remove("hidden");
  }));
  $("#workspaceApproveDraft").addEventListener("click", approveWorkspaceDraft);
}

async function approveWorkspaceDraft() {
  if (!state.workspace || !state.workspaceDraft) return;
  const btn = $("#workspaceApproveDraft");
  btn.disabled = true;
  try {
    const result = await api(`/api/workspaces/${encodeURIComponent(state.workspace.id)}/agent/approve`, {
      method: "POST",
      body: { draftId: state.workspaceDraft.id, approved: true },
    });
    toast("agent draft applied locally — nothing published");
    await openWorkspace(state.workspace.id, result.files[0]);
  } catch (err) {
    toast(err.message, "err");
    btn.disabled = false;
  }
}

async function runWorkspaceCommand(command) {
  if (!state.workspace) return toast("open a workspace first", "err");
  const output = $("#workspaceCommandOutput");
  output.textContent = `running ${command}…`;
  $$(".workspace-command").forEach((button) => { button.disabled = true; });
  try {
    const result = await api(`/api/workspaces/${encodeURIComponent(state.workspace.id)}/command`, { method: "POST", body: { command } });
    output.textContent = result.output || "(no output)";
  } catch (err) {
    output.textContent = err.message;
  } finally {
    $$(".workspace-command").forEach((button) => { button.disabled = false; });
  }
}

function initWorkspaceEvents() {
  $("#workspaceCreate").addEventListener("click", createWorkspace);
  $("#workspaceSelect").addEventListener("change", (event) => openWorkspace(event.target.value));
  $("#workspaceSave").addEventListener("click", saveWorkspaceFile);
  $("#workspaceNewFile").addEventListener("click", createWorkspaceFile);
  $("#workspaceNewPath").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      createWorkspaceFile();
    }
  });
  $("#workspaceRefreshPreview").addEventListener("click", refreshWorkspacePreview);
  $("#workspaceDraftBtn").addEventListener("click", draftWorkspaceAgent);
  $$(".workspace-command").forEach((button) => button.addEventListener("click", () => runWorkspaceCommand(button.dataset.command)));
}

/* ---------------- coin + read-only wallet ---------------- */

async function loadCoin() {
  if (state.coinLoading || state.coinLoaded) return;
  state.coinLoading = true;
  try {
    const cfg = await api("/api/nft/config");
    state.nftConfig = cfg;
    state.nft = { name: cfg.NFT_NAME || "R2N", symbol: cfg.SYMBOL || "MENE" };
    $("#minerSym").textContent = state.nft.symbol;
    $("#sourceContract").textContent = cfg.CONTRACT_ADDRESS || "No source contract configured";
    const repo =
      state.repos.find((r) => /coin/i.test(r.fullName)) ||
      state.repos.find((r) => r.localPath) ||
      state.repos[0];
    if (!repo) {
      $("#nftMeta").textContent = "Sync or index a repo to create its NFT provenance draft.";
      return;
    }
    state.nftRepo = repo;
    state.nftMeta = await api(`/api/nft/metadata?repo=${encodeURIComponent(repo.fullName)}`);
    state.coinLoaded = true;
    renderCoin();
  } catch (err) {
    $("#nftMeta").textContent = `Could not load coin metadata: ${err.message}`;
  } finally {
    state.coinLoading = false;
  }
}

function renderCoin() {
  if (!state.nftRepo || !state.nftMeta) return;
  const [owner, name] = state.nftRepo.fullName.split("/");
  const card = `/api/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/card.svg`;
  $("#nftCard").src = card;
  $("#nftCard").alt = `${state.nftRepo.fullName} provenance card`;
  $("#nftCard").hidden = false;
  const attributes = (state.nftMeta.attributes || []).slice(0, 8);
  $("#nftMeta").innerHTML = `
    <p>${esc(state.nftMeta.description || "Mint-ready provenance draft.")}</p>
    <div class="pill-list">${attributes
      .map((a) => `<span class="pill">${esc(a.trait_type)}: ${esc(a.value)}</span>`)
      .join("")}</div>`;
  $("#nftDownload").href = `/api/nft/metadata?repo=${encodeURIComponent(state.nftRepo.fullName)}&download=1`;
  $("#mintConfigLink").href = `/api/nft/mint-config?repo=${encodeURIComponent(state.nftRepo.fullName)}`;
  renderWallet();
}

function renderWallet() {
  const status = $("#walletStatus");
  if (!status) return;
  const provider = window.ethereum;
  state.wallet.available = Boolean(provider);
  if (state.wallet.address) {
    status.textContent = `connected read-only · ${state.wallet.chainId || "chain unknown"}`;
    $("#walletAddress").textContent = state.wallet.address;
  } else if (!provider) {
    status.textContent = "No injected wallet in this preview — simulator remains available";
    $("#walletAddress").textContent = "not connected";
  } else {
    status.textContent = "Wallet available · connection requires your click";
    $("#walletAddress").textContent = "not connected";
  }
}

async function initWallet() {
  renderWallet();
  const provider = window.ethereum;
  if (!provider) return;
  try {
    // eth_accounts is a read-only lookup and does not open a wallet prompt.
    const accounts = await provider.request({ method: "eth_accounts" });
    if (accounts?.[0]) {
      state.wallet.address = accounts[0];
      try { state.wallet.chainId = await provider.request({ method: "eth_chainId" }); } catch { /* optional */ }
    }
  } catch { /* wallet may be locked or unavailable */ }
  renderWallet();
}

async function connectWallet() {
  const provider = window.ethereum;
  if (!provider) {
    renderWallet();
    toast("No injected wallet here. You can still use the local simulator.", "err");
    return;
  }
  const btn = $("#walletConnect");
  btn.disabled = true;
  try {
    // This is the only wallet method that can prompt. It requests an account
    // address, not a signature, private key, mint, transfer, or payout.
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!accounts?.[0]) throw new Error("The wallet returned no account");
    state.wallet.address = accounts[0];
    try { state.wallet.chainId = await provider.request({ method: "eth_chainId" }); } catch { /* optional */ }
    renderWallet();
    toast("Wallet address connected read-only");
  } catch (err) {
    toast(err.code === 4001 ? "Wallet connection cancelled" : err.message, "err");
  } finally {
    btn.disabled = false;
  }
}

function forgetWallet() {
  state.wallet.address = null;
  state.wallet.chainId = null;
  renderWallet();
  toast("Address forgotten for this tab — wallet permissions were not changed");
}

async function toggleWakeLock() {
  const btn = $("#wakeLockBtn");
  if (state.wakeLock) {
    await state.wakeLock.release();
    state.wakeLock = null;
    btn.textContent = "Keep screen on";
    return;
  }
  if (!navigator.wakeLock) return toast("Screen wake lock is not supported in this browser", "err");
  try {
    state.wakeLock = await navigator.wakeLock.request("screen");
    state.wakeLock.addEventListener("release", () => {
      state.wakeLock = null;
      if ($("#wakeLockBtn")) $("#wakeLockBtn").textContent = "Keep screen on";
    });
    btn.textContent = "Screen wake lock on";
    toast("Screen will stay awake only while this page is visible");
  } catch (err) {
    toast(err.message, "err");
  }
}

function resetSimulatedPoints() {
  if (!window.confirm("Reset the local simulated points? This does not affect any wallet or blockchain.")) return;
  mine.total = 0;
  mine.touches = 0;
  storage.set("girmcp.mined", "0");
  $("#coinPoints").textContent = "0.000000";
  $("#coinTouches").textContent = "0";
  $("#minerTotal").textContent = "0.000000";
  toast("Local simulator reset");
}

/* ---------------- boot ---------------- */

function initNav() {
  $$(".rail-item").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  $$(".step-tab").forEach((t) =>
    t.addEventListener("click", () => {
      const step = t.dataset.step;
      if (step === "1") {
        $("#pane-sources").classList.remove("hidden");
        $("#pane-goal").classList.add("hidden");
      } else if (step === "2" || step === "3") {
        $("#pane-sources").classList.add("hidden");
        $("#pane-goal").classList.remove("hidden");
      } else if (step === "4" && state.plan) {
        generatePack(state.plan.id);
      }
      $$(".step-tab").forEach((x) => x.classList.toggle("active", x === t));
    }),
  );
}

function initEvents() {
  $("#syncBtn").addEventListener("click", () => syncRepos(false));
  $("#emptySync").addEventListener("click", () => syncRepos(false));
  $("#emptyLocal").addEventListener("click", async () => {
    try {
      await api("/api/local/index", { method: "POST", body: {} });
      await loadAll();
      toast("this checkout indexed — try asking about it");
    } catch (err) {
      toast(err.message, "err");
    }
  });
  $("#copyEndpoint").addEventListener("click", () => copy(`${location.origin}/mcp`, "MCP endpoint copied"));
  $("#repoSearch").addEventListener("input", renderRepos);
  $("#repoSort").addEventListener("change", renderRepos);
  $("#reversePick").addEventListener("change", (e) => openReverse(e.target.value));
  $("#buildSearch").addEventListener("input", renderBuilderPane);
  $("#clearPicks").addEventListener("click", () => {
    state.picked.clear();
    renderBuilderPane();
  });
  $("#planBtn").addEventListener("click", makePlan);
  $$("#modeSeg button").forEach((b) =>
    b.addEventListener("click", () => {
      state.mode = b.dataset.mode;
      $$("#modeSeg button").forEach((x) => x.classList.toggle("active", x === b));
    }),
  );
  $$("#kindGrid button").forEach((b) => b.addEventListener("click", () => selectKind(b.dataset.kind)));
  $("#walletConnect").addEventListener("click", connectWallet);
  $("#walletForget").addEventListener("click", forgetWallet);
  $("#wakeLockBtn").addEventListener("click", toggleWakeLock);
  $("#resetMineBtn").addEventListener("click", resetSimulatedPoints);
  $$("#cfgSeg button").forEach((b) =>
    b.addEventListener("click", () => {
      state.cfgFormat = b.dataset.fmt;
      $$("#cfgSeg button").forEach((x) => x.classList.toggle("active", x === b));
      renderConfig();
    }),
  );
  $("#copyCfg").addEventListener("click", () => copy($("#cfgCode").textContent, "config copied"));
  $("#chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#chatInput");
    const text = input.value;
    input.value = "";
    input.style.height = "auto";
    ask(text);
  });
  $("#chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      $("#chatForm").requestSubmit();
    }
  });
  $("#chatInput").addEventListener("input", (e) => {
    e.target.style.height = "auto";
    e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px`;
  });
  $("#modalClose").addEventListener("click", () => $("#modal").classList.add("hidden"));
  $("#modal").addEventListener("click", (e) => {
    if (e.target.id === "modal") $("#modal").classList.add("hidden");
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") $("#modal").classList.add("hidden");
    if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      $("#repoSearch").focus();
    }
  });
}

async function boot() {
  initMineLayer();
  initNav();
  initWorkspaceEvents();
  initEvents();
  await initWallet();
  try {
    const me = await api("/api/me");
    $("#githubState").textContent = me.authenticated ? `github · ${me.login}` : "github · no token";
    $("#githubState").classList.toggle("ok", me.authenticated);
  } catch {
    $("#githubState").textContent = "github · unknown";
  }
  await loadAll();
  await loadCoin();
  if (!state.repos.length) {
    setView("repos");
  }
}

boot();

#!/usr/bin/env node
// GIRMCP CLI — everything the UI does, from a terminal.
import fs from "node:fs";
import path from "node:path";
import * as store from "./lib/store.js";
import * as gh from "./lib/github.js";
import * as indexer from "./lib/indexer.js";
import * as retrieval from "./lib/retrieval.js";
import * as r2n from "./lib/r2n.js";
import { repoCardSvg } from "./lib/card.js";

const argv = process.argv.slice(2);
const cmd = argv[0];
const flags = {};
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith("--")) continue;
  const key = argv[i].replace(/^--/, "");
  const next = argv[i + 1];
  if (next && !next.startsWith("--")) {
    flags[key] = next;
    i++;
  } else flags[key] = true;
}
const positional = argv.slice(1).filter((a) => !a.startsWith("--") && !Object.values(flags).includes(a));

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
};

function table(rows, cols) {
  if (!rows.length) return "(none)";
  const widths = cols.map((col) => Math.max(col.length, ...rows.map((r) => String(r[col] ?? "").length)));
  const head = cols.map((col, i) => col.toUpperCase().padEnd(widths[i])).join("  ");
  const body = rows.map((r) => cols.map((col, i) => String(r[col] ?? "").padEnd(widths[i])).join("  "));
  return [c.dim(head), ...body].join("\n");
}

async function main() {
  switch (cmd) {
    case undefined:
    case "help":
    case "--help":
      console.log(`
${c.bold("GIRMCP")} — make every repo talk, then build from them.

  node server/cli.js serve                      run UI + MCP + API  (or: npm run repo:serve)
  node server/cli.js setup                      index this checkout + write MCP configs (offline)
  node server/cli.js setup --serve              setup, then start the server (or: npm run repo:quickstart)
  node server/cli.js sync [--force] [--limit N] gitreverse every repo you own
  node server/cli.js local [dir]                index a local checkout (no network)
  node server/cli.js repos                      list indexed repos
  node server/cli.js spec <repo> [--json]       full gitreverse spec
  node server/cli.js ask "<question>" [--repo a,b]   talk to your repos
  node server/cli.js plan --repos a,b --goal "..." --mode app|nft|both --kind website|editor|phone|game|poster|video|chatbot|shop
  node server/cli.js build --repos a,b [--mode both] [--kind website]  write a draft pack zip
  node server/cli.js approve <packId>               record local approval only (never publish/mint)
  node server/cli.js card <repo> [--out file.svg]     repo card (also NFT image)
  node server/cli.js mcp-config                 write mcp.json + per-repo configs
  node server/cli.js stats
`);
      return;

    case "setup": {
      const major = Number(process.versions.node.split(".")[0]);
      if (major < 18) throw new Error(`Node 18+ is required; found ${process.version}`);
      const spec = indexer.indexLocalRepo(store.ROOT, { name: path.basename(store.ROOT) });
      const { bundle } = indexer.writeAllMcpConfigs();
      console.log(c.green("ready") + ` — indexed ${spec.fullName} (${spec.tree.fileCount} files)`);
      console.log(c.dim(`MCP bundle: ${Object.keys(bundle.mcpServers).length} endpoints (collection + scoped repos)`));
      console.log(c.dim("paths:"));
      console.log(`  app/index.html\n  server/index.js\n  data/repos/${spec.id}.json\n  data/mcp.json\n  mcp.json (generated, git-ignored)`);
      if (flags.serve) {
        console.log(c.dim("starting GIRMCP on 0.0.0.0…"));
        await import("./index.js");
      } else {
        console.log(c.dim("\nnext: npm run repo:serve  ·  optional GitHub sync: npm run repo:sync"));
      }
      return;
    }

    case "serve": {
      await import("./index.js");
      return;
    }

    case "sync": {
      console.log(c.dim(`syncing${flags.limit ? ` (limit ${flags.limit})` : ""}…`));
      const job = await indexer.syncAll({
        force: Boolean(flags.force),
        limit: Number(flags.limit || 200),
        include: flags.repos ? String(flags.repos).split(",") : null,
      });
      indexer.writeAllMcpConfigs();
      console.log(`${c.green("done")} ${job.done - job.failed} indexed, ${job.failed} failed in ${Math.round((Date.now() - Date.parse(job.startedAt)) / 1000)}s`);
      for (const e of job.errors.slice(0, 10)) console.log(`  ${c.yellow("!")} ${e.repo}: ${e.error}`);
      return;
    }

    case "local": {
      const dir = path.resolve(positional[0] || store.ROOT);
      const spec = indexer.indexLocalRepo(dir, { name: flags.name || path.basename(dir) });
      indexer.writeMcpConfig(spec);
      console.log(`${c.green("indexed")} ${spec.fullName} — ${spec.tree.fileCount} files, talk ${spec.talkability}/100`);
      console.log(spec.summary);
      return;
    }

    case "repos": {
      const rows = store
        .listRepoSpecs()
        .sort((a, b) => b.talkability - a.talkability)
        .map((s) => ({
          repo: s.fullName,
          runtime: s.stack.runtime,
          files: s.tree.fileCount,
          deps: s.dependencies.length,
          routes: s.apiSurface.length,
          talk: s.talkability,
          fork: s.fork ? "yes" : "",
        }));
      console.log(table(rows, ["repo", "runtime", "files", "deps", "routes", "talk", "fork"]));
      console.log(c.dim(`\n${rows.length} repos · ${indexer.stats().totalFiles} files indexed`));
      return;
    }

    case "spec": {
      const spec = store.getRepoSpec(positional[0] || "");
      if (!spec) {
        console.error(`No spec for "${positional[0]}". Try: node server/cli.js repos`);
        process.exitCode = 1;
        return;
      }
      if (flags.json) return console.log(JSON.stringify(spec, null, 2));
      console.log(c.bold(`\n${spec.fullName}`) + c.dim(`  ${spec.stack.runtime} · talk ${spec.talkability}/100`));
      console.log(spec.description || c.dim("(no description)"));
      console.log(`\n${c.cyan("stack")}     ${spec.stack.labels.join(", ") || "—"}`);
      console.log(`${c.cyan("size")}      ${spec.tree.fileCount} files (${spec.tree.codeFiles} code, ${Math.round(spec.tree.codeBytes / 1024)} KB)`);
      console.log(`${c.cyan("entry")}     ${spec.entrypoints.slice(0, 5).join(", ") || "—"}`);
      console.log(`${c.cyan("dirs")}      ${spec.tree.topDirs.slice(0, 8).map((d) => `${d.dir}(${d.count})`).join(" ")}`);
      console.log(`${c.cyan("layers")}    ${(spec.architecture?.layers || []).map((l) => `${l.layer}:${l.dirs.join("/")}`).join(" → ") || "flat"}`);
      console.log(`${c.cyan("routes")}    ${spec.apiSurface.length ? spec.apiSurface.slice(0, 8).map((r) => `${r.method} ${r.path}`).join(", ") : "none"}`);
      console.log(`${c.cyan("deps")}      ${spec.dependencies.slice(0, 10).map((d) => d.name).join(", ") || "—"}`);
      console.log(`${c.cyan("env")}       ${spec.envVars.slice(0, 10).join(", ") || "—"}`);
      console.log(`${c.cyan("run")}       ${spec.commands.slice(0, 5).map((s) => s.command).join(" | ") || "—"}`);
      console.log(`${c.cyan("risks")}     ${spec.risks.length}`);
      for (const r of spec.risks) console.log(`  ${r.level === "high" ? c.yellow("▲") : "·"} [${r.level}] ${r.issue}`);
      return;
    }

    case "ask": {
      const q = positional.join(" ") || flags.q;
      if (!q) {
        console.error('usage: ask "does this repo have an API?"');
        process.exitCode = 1;
        return;
      }
      const res = await retrieval.chat({ message: q, repos: flags.repo ? String(flags.repo).split(",") : [] });
      console.log(`\n${res.answer}\n`);
      if (res.citations.length) {
        console.log(c.dim("sources:"));
        for (const ct of res.citations.slice(0, 10)) console.log(c.dim(`  ${ct.repo} · ${ct.path} — ${ct.note}`));
      }
      return;
    }

    case "plan": {
      const plan = r2n.plan({
        repoRefs: flags.repos ? String(flags.repos).split(",") : [],
        goal: flags.goal || "Ship an R2N build",
        mode: flags.mode || "both",
        name: flags.name,
        kind: flags.kind || "website",
      });
      console.log(c.bold(`\n${plan.name}`) + c.dim(`  ${plan.estimate.totalHours}h (${plan.estimate.sizeBand}) · ${plan.repos.length} repos`));
      for (const phase of plan.phases) {
        console.log(`\n${c.cyan(phase.name.toLowerCase())} ${c.dim(`${phase.estHours}h`)} — ${phase.intent}`);
        phase.steps.forEach((s, i) => console.log(`  ${i + 1}. ${s.title}${s.detail ? c.dim(` — ${s.detail}`) : ""}`));
      }
      console.log(c.dim(`\nplan id ${plan.id} · hash ${plan.planHash}`));
      return;
    }

    case "build": {
      const plan = r2n.plan({
        repoRefs: flags.repos ? String(flags.repos).split(",") : [],
        goal: flags.goal || "Ship an R2N build",
        mode: flags.mode || "both",
        name: flags.name,
        kind: flags.kind || "website",
      });
      const pack = r2n.buildPack({ planId: plan.id, mode: flags.mode || null });
      console.log(`${c.green("pack")} ${pack.packId} — ${pack.files.length} files, ${(pack.totalBytes / 1024).toFixed(1)} KB`);
      for (const f of pack.files) console.log(`  ${f.name}`);
      const zipPath = r2n.packZipPath(pack.packId);
      const out = flags.out ? path.resolve(flags.out) : path.join(store.ROOT, `${pack.packId}.zip`);
      if (zipPath) {
        fs.copyFileSync(zipPath, out);
        console.log(c.dim(`\nzip → ${out}`));
      }
      return;
    }

    case "card": {
      const spec = store.getRepoSpec(positional[0] || "");
      if (!spec) {
        console.error("No spec. Run sync first.");
        process.exitCode = 1;
        return;
      }
      const out = path.resolve(flags.out || `${spec.id}.svg`);
      fs.writeFileSync(out, repoCardSvg(spec));
      console.log(`${c.green("card")} ${out}`);
      return;
    }

    case "approve": {
      const approval = r2n.approvePack(positional[0] || "", { approved: true });
      console.log(c.green("approved local draft") + ` ${approval.packId}`);
      console.log(c.dim("No push, publish, mint, or wallet transaction was performed."));
      return;
    }

    case "mcp-config": {
      const { bundle } = indexer.writeAllMcpConfigs();
      console.log(JSON.stringify(bundle, null, 2));
      console.log(c.dim(`\nwrote mcp.json + ${store.listRepoSpecs().length} per-repo configs in data/mcp/`));
      return;
    }

    case "stats": {
      console.log(JSON.stringify(indexer.stats(), null, 2));
      return;
    }

    default:
      console.error(`Unknown command: ${cmd}. Try: node server/cli.js help`);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`\n${c.yellow("error")} ${err.message}`);
  if (/auth|401/i.test(err.message)) console.log(c.dim("GitHub auth: export GH_TOKEN=<token with repo read scope>"));
  process.exitCode = 1;
});

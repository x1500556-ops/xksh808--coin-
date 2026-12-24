# GIRMCP / BYOXKSH808 wiki

Start here for the shortest safe path through this repo. Every page links back to this hub and includes exact paths.

## First 60 seconds

```sh
npm run repo:quickstart
```

This indexes the current checkout, writes local MCP configuration, and starts the UI/API/MCP server on `0.0.0.0:8080`. No `npm install` is needed for the GIRMCP server itself. The original HashLips React dapp still needs its normal dependency install if you want to run that separate app.

Prefer separate steps? Use [`npm run repo:setup`](./docs/setup.md), then `npm run repo:serve`.

## Path map

| Path | Purpose |
|---|---|
| `server/index.js` | HTTP server, preview UI, JSON API, and MCP transport |
| `server/cli.js` | Setup, sync, ask, plan, build, approval, and config commands |
| `server/lib/gitreverse.js` | Repository reverse-engineering rules |
| `server/lib/indexer.js` | GitHub/local indexing and MCP config generation |
| `server/lib/retrieval.js` | Grounded chat, search, and file reads |
| `server/lib/r2n.js` | Repo → Next plans, packs, NFT metadata, and approval records |
| `server/lib/workspace.js` | Browser project files, safe checks, previews, Git, ZIPs, and approval-gated agent drafts |
| `app/index.html` | Builder UI shell and phone-friendly Workspace view |
| `app/app.js` | UI behavior, touch simulator, and read-only wallet connection |
| `app/styles.css` | Glass/dark design system |
| `nft/` | Tracked, unminted NFT provenance draft |
| `data/` | Generated specs, plans, packs, approvals, and workspaces; git-ignored |
| `mcp.example.json` | Tracked MCP client template |
| `mcp.json` | Generated local bundle; git-ignored |

## Wiki pages

- [Setup and quickstart](./docs/setup.md) — install-free GIRMCP startup, verification, and troubleshooting.
- [GIRMCP and MCP](./docs/girmcp.md) — endpoint, tools, data flow, and source paths.
- [R2N / BYOXKSH808 builder](./docs/r2n.md) — templates, phases, packs, and approval gate.
- [Browser project workspace](./docs/workspace.md) — phone editor, safe checks, previews, downloads, and agent approval.
- [Coin, NFT, and wallet](./docs/coin.md) — what the canvas and wallet actually do.
- [Real mining with your own coin](./docs/real-mining.md) — the direct answer and the requirements for a real implementation.

## Backlinks

- [README and original dapp instructions](./README.md)
- [NFT draft notes](./nft/README.md)
- [Pull request #1](https://github.com/x1500556-ops/xksh808--coin-/pull/1)

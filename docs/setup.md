# Setup and quickstart

← [Wiki hub](../WIKI.md) · [GIRMCP](./girmcp.md) · [Real mining](./real-mining.md)

## No-friction path

Requirement: **Node.js 18 or newer** and Git for local indexing. The GIRMCP server has no runtime npm dependencies, so do **not** run `npm install` just to use it.

```sh
npm run repo:quickstart
```

That single command runs setup and then starts the server. Open the Arena preview or visit `http://localhost:8080` when running locally.

If you want to inspect the setup before starting the server:

```sh
npm run repo:setup
npm run repo:serve
```

## What setup does

1. Reads the current checkout, including non-ignored new source files.
2. Writes a local gitreverse spec under `data/repos/`.
3. Writes generated MCP configuration to `data/mcp.json` and `mcp.json`.
4. Prints the important paths and the next command.

It does not need a GitHub token and does not sync GitHub by default. To add your GitHub repos afterward:

```sh
GH_OWNER=x1500556-ops npm run repo:sync
```

Set `GH_TOKEN` or `GITHUB_TOKEN` in the server environment if GitHub access is required. Never put a token in the wiki, source files, or chat.

## Verify

```sh
curl http://localhost:8080/api/health
curl http://localhost:8080/api/stats
```

Expected health shape: `ok: true`, a server name, GitHub token status, and an indexed count. A fresh local setup can work with `indexed: 1`; GitHub sync increases it.

## Paths to know first

| Path | Purpose |
|---|---|
| `package.json` | npm scripts, including `repo:setup` and `repo:quickstart` |
| `server/cli.js` | command implementations |
| `server/index.js` | server entrypoint |
| `app/index.html` | builder page and Workspace view |
| `server/lib/workspace.js` | browser project workspace engine |
| `data/workspaces/` | generated phone-workspace projects and drafts; git-ignored |
| `data/repos/` | generated repo specs |
| `data/mcp.json` | generated collection bundle |
| `mcp.json` | generated root bundle, ignored by Git |
| `mcp.example.json` | tracked template to copy/edit |

## Troubleshooting

- **Port already in use:** `PORT=8081 npm run repo:quickstart`.
- **Node version error:** upgrade to Node 18+.
- **GitHub sync fails:** local setup still works; check owner/token permissions and the sync error.
- **Original React dapp:** run `npm install` only when you intentionally want that separate HashLips app; it is not required for GIRMCP.

→ Next: [GIRMCP and MCP](./girmcp.md) · [Coin and real mining](./coin.md)

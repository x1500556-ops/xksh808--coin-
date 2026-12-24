# GIRMCP and MCP

← [Wiki hub](../WIKI.md) · [Setup](./setup.md) · [R2N builder](./r2n.md)

## One endpoint, optional repo scope

```text
POST /mcp
POST /mcp?repo=owner/name
```

Send MCP JSON-RPC 2.0 messages such as `initialize`, `tools/list`, and `tools/call`. The server supports streamable HTTP-style JSON responses and also exposes discovery through GET.

Tools include:

- `list_repos`, `repo_overview`, `gitreverse`
- `search_code`, `read_file`, `ask_repos`
- `r2n_plan`, `r2n_build`, `r2n_approve`
- `nft_metadata`, `nft_mint_config`
- `sync_repos`

`r2n_approve` records a local review decision. It does not push, publish, mint, or sign a wallet transaction.

## Request flow

```text
GitHub API or local git files
        ↓
server/lib/indexer.js
        ↓
server/lib/gitreverse.js → data/repos/*.json
        ↓
server/lib/retrieval.js → search/chat/file reads
        ↓
server/lib/mcp.js → /mcp
```

## Paths

| Path | Role |
|---|---|
| `server/index.js` | route handling and static UI |
| `server/lib/github.js` | read-only GitHub client; owner derivation avoids requiring `/user` |
| `server/lib/net.js` | zero-dependency HTTP/HTTPS client |
| `server/lib/store.js` | JSON-on-disk storage |
| `server/lib/indexer.js` | sync and MCP config generation |
| `server/lib/gitreverse.js` | stack/API/dependency/env/risk extraction |
| `server/lib/retrieval.js` | grounded retrieval |
| `server/lib/mcp.js` | MCP tools and JSON-RPC handling |
| `data/repos/` | generated specs, not committed |
| `mcp.example.json` | tracked client template |

## Commands

```sh
npm run repo:local       # index this checkout offline
npm run repo:sync        # sync GitHub repos
npm run repo:spec local/xksh808--coin-
npm run repo:ask "where are the API routes?"
npm run repo:mcp         # regenerate local mcp.json
```

→ Next: [R2N builder](./r2n.md) · [Setup troubleshooting](./setup.md)

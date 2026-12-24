# R2N / BYOXKSH808 builder

← [Wiki hub](../WIKI.md) · [GIRMCP](./girmcp.md) · [Coin and wallet](./coin.md)

## Repo → Next

Pick one or more indexed sources, describe the result in plain words, and choose a template:

`website`, `editor`, `phone`, `game`, `poster`, `video`, `chatbot`, or `shop`.

The large **Build it** button creates a plan. **Generate draft pack** then creates a ZIP. The plan phases are:

1. **Discover** — source evidence and roles.
2. **Compose** — shell, reusable modules, and config.
3. **Wire** — API/MCP/env/chain integration.
4. **Ship** — tests, deployment notes, and README.
5. **Mint** — optional NFT metadata and mint-template phase.

## Pack contents

```text
r2n.manifest.json
provenance.json
BUILD_PLAN.md
AGENTS.md
README.md
app/index.html
app/styles.css
app/app.js
mcp/mcp.json
nft/metadata/*.json       # app/nft modes as selected
nft/mint.config.json      # zero-address draft
nft/README.md
```

Packs are generated under `data/builds/` and downloaded through `/api/r2n/pack/<packId>.zip`. Generated packs and plans are git-ignored runtime data.

## Approval gate

`RSIS808` is a review gate, not an automatic publisher. Use the UI **Approve draft** button or the `r2n_approve` MCP tool to record approval. The record explicitly says `published: false`; no push, publish, mint, or wallet transaction occurs.

## Paths

| Path | Role |
|---|---|
| `app/index.html` | Build view and template controls |
| `app/app.js` | plan/pack/approval UI |
| `server/index.js` | `/api/r2n/*` routes |
| `server/lib/r2n.js` | planning, pack generation, metadata, approval |
| `server/lib/zip.js` | dependency-free ZIP writer |
| `server/cli.js` | `plan`, `build`, and `approve` commands |
| `data/plans/` | generated plans |
| `data/builds/` | generated packs and ZIPs |
| `data/approvals/` | local approval records |

→ Next: [Coin and wallet](./coin.md) · [Real mining requirements](./real-mining.md)

# Browser project workspace

← [Wiki hub](../WIKI.md) · [Setup](./setup.md) · [Real mining](./real-mining.md)

## What this is

The **Workspace** tab is a phone-friendly, browser-based project workspace for building a real full-stack Node app and reviewing agent-style code drafts. It is a **Linux-style project workspace, not a Linux VM, container, PC emulator, or remote desktop**. The hosted preview does not start your project or expose a shell.

The starter is a zero-dependency Node 18+ app with:

- a browser UI in `public/`,
- an HTTP API in `server.js`,
- `package.json` scripts for `npm start` and `npm run check`,
- local Git history and a downloadable ZIP.

## Use it from a phone

1. Run `npm run repo:quickstart` and open the Arena preview.
2. Open **Workspace** in the left rail (or the bottom navigation on a small screen).
3. Enter an app name and tap **New workspace**.
4. Choose a file, edit its text, and tap **Save file**. Use **Add file** with a path such as `public/phone.js` to create a new file. Existing files are never overwritten by the create-only action.
5. Use **Refresh** or save a file to reload the static preview. The preview iframe is sandboxed and does not share the parent page's origin.
6. Tap **Download app .zip**, extract it on your computer, and run `npm start`. Open the local URL printed by the app.

Workspaces and their Git repositories are stored under `data/workspaces/`. That directory is runtime data and is intentionally ignored by Git. Download a ZIP if you want a portable project outside this checkout.

## Safe checks

The **Safe checks** panel exposes only three fixed commands:

| Command | What it does |
|---|---|
| **Check syntax** | Runs `node --check` on project JavaScript files; it does not execute them. |
| **Git status** | Shows the workspace branch and uncommitted files. |
| **Git diff** | Shows local changes with external diff/textconv helpers disabled. |

There is no arbitrary command field. The server does not accept `sh`, `bash`, `node server.js`, package installation, background processes, or other shell commands through this API.

## Agent drafts and approval

The agent panel can produce reviewable drafts for small status-API, contact-form, theme, and fallback planning requests. Drafts contain the proposed file contents and reasons. **No project file changes until you explicitly approve the draft.** Approval:

- checks every path and the original file hashes before writing,
- refuses to overwrite files changed after the draft was created,
- writes only to the local workspace,
- records `published: false` and never pushes, publishes, mints, signs, or sends a wallet transaction.

The current drafting engine is deterministic and rule-based; it does not call a hosted AI model or autonomously execute agent code. General autonomous agent execution is outside this hosted-preview scope. A downloaded project can be run and extended locally with your own tools.

## Preview API and full-stack boundary

The starter's preview includes a small workspace-owned API for health and items so the browser demo can be tried from the phone. This is not the downloaded app's standalone backend. Run the ZIP locally with `npm start` to use its real Node HTTP server and in-process item API (items are not persisted across restarts).

The workspace contains real files and Git history, but it is not a substitute for a full Linux development environment, dependency installation, database service, or remote desktop.

## API paths

- `GET/POST /api/workspaces`
- `GET /api/workspaces/:id`
- `GET/POST /api/workspaces/:id/file`
- `POST /api/workspaces/:id/agent/draft`
- `POST /api/workspaces/:id/agent/approve`
- `POST /api/workspaces/:id/command`
- `GET /api/workspaces/:id/download`
- `GET /api/workspaces/:id/preview/...`

Paths are confined to the workspace project. `.git`, `node_modules`, draft records, traversal paths, and symlink escapes are not editable through the file API.

## Coin and mining boundary

The coin canvas remains a separate local simulator. Workspace use does not create real coin, sats, background mining, or earnings. See [Real mining with your own coin](./real-mining.md) for the requirements and the honest current answer.

→ [Setup and quickstart](./setup.md) · [Coin, NFT, and wallet](./coin.md)

# Welcome to HashLips 👄

![](https://github.com/HashLips/hashlips_nft_minting_dapp/blob/main/logo.png)

All the code in these repos was created and explained by HashLips on the main YouTube channel.

To find out more please visit:

[📺 YouTube](https://www.youtube.com/channel/UC1LV4_VQGBJHTJjEWUmy8nA)

[👄 Discord](https://discord.com/invite/qh6MWhMJDN)

[💬 Telegram](https://t.me/hashlipsnft)

[🐦 Twitter](https://twitter.com/hashlipsnft)

[ℹ️ Website](https://hashlips.online/HashLips)

# HashLips NFT minting dapp 🔥

![](https://github.com/HashLips/hashlips_nft_minting_dapp/blob/main/banner.png)

This repo provides a nice and easy way for linking an existing NFT smart contract to this minting dapp. There are two ways of using this repo, you can go the simple route or the more complex one.

The simple route is so simple, all you need to do is download the build folder on the release page and change the configuration to fit your needs. (Follow the video for a walk through).

The more complex route allows you to add additional functionality if you are comfortable with coding in react.js. (Follow the below instructions for a walk through).

## Installation 🛠️

If you are cloning the project then run this first, otherwise you can download the source code on the release page and skip this step.

```sh
git clone https://github.com/HashLips/hashlips_nft_minting_dapp.git
```

Make sure you have node.js installed so you can use npm, then run:

```sh
npm install
```

## Usage ℹ️

In order to make use of this dapp, all you need to do is change the configurations to point to your smart contract as well as update the images and theme file.

For the most part all the changes will be in the `public` folder.

To link up your existing smart contract, go to the `public/config/config.json` file and update the following fields to fit your smart contract, network and marketplace details. The cost field should be in wei.

Note: this dapp is designed to work with the intended NFT smart contract, that only takes one parameter in the mint function "mintAmount". But you can change that in the App.js file if you need to use a smart contract that takes 2 params.

```json
{
  "CONTRACT_ADDRESS": "0x827acb09a2dc20e39c9aad7f7190d9bc53534192",
  "SCAN_LINK": "https://polygonscan.com/token/0x827acb09a2dc20e39c9aad7f7190d9bc53534192",
  "NETWORK": {
    "NAME": "Polygon",
    "SYMBOL": "Matic",
    "ID": 137
  },
  "NFT_NAME": "Nerdy Coder Clones",
  "SYMBOL": "NCC",
  "MAX_SUPPLY": 1000,
  "WEI_COST": 75000000000000000,
  "DISPLAY_COST": 0.075,
  "GAS_LIMIT": 285000,
  "MARKETPLACE": "Opeansea",
  "MARKETPLACE_LINK": "https://opensea.io/collection/nerdy-coder-clones",
  "SHOW_BACKGROUND": true
}
```

Make sure you copy the contract ABI from remix and paste it in the `public/config/abi.json` file.
(follow the youtube video if you struggle with this part).

Now you will need to create and change 2 images and a gif in the `public/config/images` folder, `bg.png`, `example.gif` and `logo.png`.

Next change the theme colors to your liking in the `public/config/theme.css` file.

```css
:root {
  --primary: #ebc908;
  --primary-text: #1a1a1a;
  --secondary: #ff1dec;
  --secondary-text: #ffffff;
  --accent: #ffffff;
  --accent-text: #000000;
}
```

Now you will need to create and change the `public/favicon.ico`, `public/logo192.png`, and
`public/logo512.png` to your brand images.

Remember to update the title and description the `public/index.html` file

```html
<title>Nerdy Coder Clones</title>
<meta name="description" content="Mint your Nerdy Coder Clone NFT" />
```

Also remember to update the short_name and name fields in the `public/manifest.json` file

```json
{
  "short_name": "NCC",
  "name": "Coder Clone NFT"
}
```

After all the changes you can run.

```sh
npm run start
```

Or create the build if you are ready to deploy.

```sh
npm run build
```

Now you can host the contents of the build folder on a server.

That's it! you're done.

---

## GIRMCP + R2N / BYOXKSH808

This checkout also contains a zero-dependency Node server for reverse-engineering repos, talking to them over MCP, and turning selected repos into a downloadable build pack.

### Run the builder

[Open the linked wiki and path map](WIKI.md) for setup, architecture, coin, and real-mining notes.

```sh
npm run repo:quickstart
# or, separately:
npm run repo:setup
npm run repo:serve
# open http://localhost:8080
```

`repo:quickstart` indexes the current checkout and starts the server without requiring `npm install` for GIRMCP. The server binds `0.0.0.0` for the Arena preview. Index the current checkout without network access, or sync your GitHub owner (the owner is derived from `origin`, or set `GH_OWNER` explicitly):

```sh
npm run repo:local
GH_OWNER=x1500556-ops npm run repo:sync
```

`data/` contains generated specs, plans, packs, approval records, and browser workspaces and is intentionally git-ignored. `mcp.example.json` is the tracked MCP template; `npm run repo:mcp` writes the full local `mcp.json` after indexing.

### Talk to repos over MCP

```text
POST /mcp
POST /mcp?repo=owner/name
```

Send JSON-RPC 2.0 messages such as `initialize`, `tools/list`, and `tools/call`. The server exposes repository inventory, gitreverse specs, code/file reads, grounded repo chat, R2N planning/building, NFT metadata, mint templates, sync, and explicit draft approval. `r2n_approve` records approval only; it never pushes, publishes, mints, or signs a wallet transaction.

### BYOXKSH808 builder

The Build view offers plain-language templates for **website, editor, phone, game, poster, video, chatbot, and shop**. One tap creates a phased plan; the next step creates a ZIP containing the app shell, provenance, build plan, agent notes, MCP wiring, and optional NFT metadata. Packs start as drafts. RSIS808 approval is a local review gate, and any later repository work should use a branch and PR rather than overwrite `main`.

### Browser project workspace

Open **Workspace** for a phone-friendly editor with real project files, a sandboxed static preview, fixed syntax/Git checks, a downloadable zero-dependency Node starter, and approval-gated agent drafts. It is a browser project workspace—not a Linux VM or remote desktop—and does not expose arbitrary shell commands or publish anything automatically. See the [workspace guide](docs/workspace.md) for the full-stack/local-run boundary and approval behavior.

### Coin and wallet boundary

The coin canvas is a visual layer beneath the glass UI. Touch/move adds **local simulated points** while the page is visible; it pauses in a hidden tab and does not mine real coin or sats, use wallet funds, or promise earnings. A tracked draft is in `nft/`; the Coin view can also generate mint-ready ERC-721 metadata and a zero-address mint template, but does not mint anything. Wallet connection is read-only (`eth_accounts` / user-initiated `eth_requestAccounts`) and never requests a seed phrase, signature, transfer, or payout. Any future on-chain action requires a separate explicit approval.

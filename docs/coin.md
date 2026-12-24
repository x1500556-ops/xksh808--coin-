# Coin, NFT, and wallet

← [Wiki hub](../WIKI.md) · [R2N builder](./r2n.md) · [Real mining](./real-mining.md)

## What the coin layer does now

The canvas in `app/app.js` sits beneath the glass UI. Touch/move adds **local simulated points** while the page is visible. The loop pauses in a hidden tab. These points are not coin, sats, a blockchain balance, or a promise of money.

The wallet integration is read-only:

- `eth_accounts` looks up already authorized accounts without opening a prompt.
- `eth_requestAccounts` is called only from the user's **Connect wallet** click.
- The app does not request a seed phrase, private key, signature, mint, transfer, or payout.

## Tracked NFT draft

| Path | Contents |
|---|---|
| `nft/image.svg` | generated repo identity card |
| `nft/metadata/xksh808-coin.json` | draft ERC-721 metadata and provenance |
| `nft/mint.config.json` | zero-address, zero-cost template |
| `nft/README.md` | safety and minting prerequisites |

The NFT is **unminted and valueless as supplied**. A real mint requires a pinned metadata image, a real contract address, and a separate user-approved transaction.

## If you own your own coin

You can build a real mining/reward system **if you control a contract with a real reward, claim, stake, or mining mechanism**. Merely owning an ERC-20 or ERC-721 does not automatically create mining or income. See [Real mining with your own coin](./real-mining.md) for the exact checklist.

→ Next: [Real mining requirements](./real-mining.md) · [Setup](./setup.md)

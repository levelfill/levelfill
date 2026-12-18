# Levelfill

An RFQ book for tokenized stocks where every buyer in the same minute ends up at the best price anyone in that minute was shown on chain.

A dealer's prices for a day sit in a hash chain: each step deeper is one tick cheaper. Filling a quote reveals its preimage, so once one buyer gets a deep price, anyone can prove it and every other buyer of that minute is rebated down to it. The worst-case rebate is locked from the dealer's bond inside each fill, so an accepted fill is always covered.

This is a prototype. It runs on a private test chain with play tokens. It has not been audited. Live demo: https://levelfill.xyz

## Run it

```sh
npm install
git clone --depth 1 --branch v1.11.0 https://github.com/foundry-rs/forge-std lib/forge-std
npm run build      # compile the contracts
npm run local      # site at http://localhost:3490
```

The site starts its own local chain (anvil), deploys the real contracts, and reads the NVDA reference price from Robinhood Chain mainnet.

## Test it

```sh
npm test           # JS tests, contract unit and attack tests, fuzz, 200 invariant runs
npm run test:deep  # 10,000 invariant runs x 500 actions, takes several minutes
npm run demo       # three full scenarios on a local chain
```

## Layout

| Path | What |
|---|---|
| `contracts/MFNBook.sol` | The book: bonds, quotes, fills, reports, rebates |
| `contracts/HashChain.sol`, `SlotTree.sol` | Price chain and per-minute Merkle tree |
| `offchain/chain.mjs` | Dealer chain generator, byte-for-byte equal to the Solidity (checked through `vectors/day.json`) |
| `offchain/maker.mjs`, `api.mjs` | Dealer bot and quote API |
| `offchain/taker.mjs` | Taker SDK: checks every quote against chain, reports deeper prices, claims rebates |
| `offchain/keeper.mjs` | Closes finished minutes |
| `server.mjs`, `public/` | The site |

## What it does not cover

- Discounts paid outside the contract.
- A deep quote that is never filled and never reported.
- A dealer who gets a second address past the owner's allowlist.

Do not describe this as a best-price guarantee.

## License

MIT, see `LICENSE`.

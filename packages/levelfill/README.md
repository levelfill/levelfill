# levelfill

Tools for [Levelfill](https://levelfill.xyz), a contract for buying stock tokens on Robinhood Chain where everyone who buys from the same dealer in the same minute ends at the best price anyone got that minute.

- **Check a quote yourself**, with the same hash chain and Merkle math as the contract, before you sign anything.
- **Read real same-minute prices** from the free Levelfill API: Arcus trades on Robinhood Chain mainnet, read only.
- **The contract ABI**, for your own calls.

> Unaudited prototype. The contract runs on Robinhood Chain testnet with test tokens worth nothing. The API reads real mainnet trades but never signs or sends anything. Not financial advice.

```sh
npm install levelfill
```

Node 20.10 or later, ES modules.

## Is this price fair?

```js
import { market, checkPrice } from "levelfill";

const { rows } = await market();            // one row per stock token traded on Arcus in the last day
const nvda = rows.find((r) => r.symbol === "NVDA");
const verdict = await checkPrice({ token: nvda.token, side: "buy", price: 140.9 });
console.log(verdict);                        // compared with the last trades of that token, the same way
```

## Did a wallet pay more than the person next to it?

```js
import { walletTrades } from "levelfill";

const result = await walletTrades("0xYourWallet", { all: true });
// each trade, with the best price anyone got for the same token, the same way, in the same minute
```

The server reads the address once and drops it. It is not stored or logged.

## Check a quote the way the contract does

A dealer's prices for a day sit in a hash chain: each step deeper is one tick cheaper. A quote reveals a preimage, and hashing it `depth` times must land on the tip the dealer committed to in the day's Merkle root.

```js
import { verifyQuote, amountOf, ASK } from "levelfill";

const ok = verifyQuote({ root, leaf, proof, side: ASK, depth, preimage });
const cost = amountOf(ASK, leaf, ref, depth, size); // what you pay, rounded exactly like the contract
```

`typedQuote()` gives the EIP-712 data the dealer signs (one buyer, one size, one use), and `exposureOf()` the worst-case refund a fill locks from the dealer's deposit. `bookAbi` is the contract ABI.

## Links

- Site and live demo: https://levelfill.xyz
- How it works: https://levelfill.xyz/how
- Source: https://github.com/levelfill/levelfill
- Report a problem: https://levelfill.xyz/report

MIT

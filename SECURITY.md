# Security

Levelfill is an unaudited prototype. Do not put real money in these contracts.

## Reporting a problem

Please do not open a public issue for a vulnerability. Report it privately at https://levelfill.xyz/report (also named in https://levelfill.xyz/.well-known/security.txt). Only the owner reads reports; no IP address is stored. This is a prototype on play money, so there is no reward.

Include the contract or file, the steps, and what an attacker gains. A failing Foundry test is the most useful form.

## Known limits

These are by design, not bugs:

- The owner chooses which addresses may deal, one per dealer. The contract cannot tell if a dealer runs a second address the owner allowed by mistake.
- Discounts paid outside the contract are invisible to it.
- A deep quote that is never filled and never reported creates no rebate.
- Reports in the first minute after a slot closes earn no bounty (`GRACE`), so a taker cannot fill shallow and report their own quote for a bonus.

## Fixed after internal review (17 Dec 2026)

Each has a `test_review_*` test in `test/Book.t.sol`.

1. Second dealer address: dealing now needs the owner's allowlist.
2. Quotes not bound to size: the maker signs taker, size, minute, side, depth and nonce, one use only.
3. Stale reference prices: refs can be posted at most `LEAD` (2 minutes) before their minute.
4. Dealer claiming a bounty on its own hidden quote: half of each fine goes to the takers, so self-reporting still loses money.
5. Rebate tied to the sender: stock and rebate go to the named `taker`.

An external audit is still needed before mainnet.

## Fixed in the site (18 Dec 2026)

6. The page's `/rpc` lets visitors' wallets send transactions to the test chain, and the play tokens were the test suite's `MockToken`, which has an open `pause()`. Anyone could have frozen every transfer. The site now deploys `contracts/PlayToken.sol`, which has no pause.
7. A wallet purchase holds the test chain's clock until the buyer signs. One visitor could hold it for several sessions in a row; now each wallet and each visitor has at most one open minute, held for at most 2 minutes.
8. `PlayToken.mint` was open to anyone through `/rpc`, so the supply could be pushed to the uint256 limit and no visitor could be given play money again. Only the deployer (the server) can mint now (`NotMinter`).
9. Anyone could cancel another visitor's open purchase by sending that wallet's address to `/api/trade`. Only the visitor who opened a minute can close it early now, and the status answer no longer includes who opened it.
10. Anyone can finalize a minute or claim a buyer's rebate through `/rpc` just before the server does (the rebate still goes to the buyer). The server now reads the outcome instead of failing the run.

## Second internal review (18 Dec 2026, after launch)

Nothing above low severity. Contract checks that held: bond accounting (locked exposure covers fines plus the pool), quote signatures and the leaf position, report and finalize windows, overflow bounds, reentrancy, per-minute seeds, and fills pulling only from the sender. Fixed in the site:

11. While a buyer's minute is held, `/rpc` takes transactions only from that buyer: each relayed transaction mines a block and moves the clock, so strangers could push the minute past its end.
12. A buyer's status is answered only to the visitor who opened it.
13. At most three purchases may be open or starting at once, so nobody can fill the line with holds.
14. The page cache no longer keeps misses and is bounded; the public folder check includes the path separator.

Known and accepted: anyone can name any wallet in `/api/trade`; a stranger who does so keeps that wallet waiting for up to two minutes. A signed request would stop it, at the cost of one more wallet prompt.

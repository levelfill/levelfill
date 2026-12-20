// The stock-price reader: open or closed market, the right minute for a trade, and the sign of "worse than the stock".
import { test } from "node:test";
import assert from "node:assert/strict";
import { Quotes, vsStock } from "../offchain/quotes.mjs";

const NVDA = "0x" + "a".repeat(40), TSLA = "0x" + "b".repeat(40);
const body = (spy) => ({
  quotes: [
    { tokenSymbol: "SPY", tokenBid: String(spy), tokenAsk: String(spy + 0.02), deployments: [{ chainId: 4663, contractAddress: "0x" + "c".repeat(40) }] },
    { tokenSymbol: "NVDA", tokenBid: "100", tokenAsk: "100.10", deployments: [{ chainId: 4663, contractAddress: NVDA.toUpperCase().replace("0X", "0x") }] },
    { tokenSymbol: "TSLA", tokenBid: "400", tokenAsk: "400.2", isTradingHalt: true, deployments: [{ chainId: 4663, contractAddress: TSLA }] },
    { tokenSymbol: "BAD", tokenBid: "10", tokenAsk: "5", deployments: [{ chainId: 4663, contractAddress: "0x" + "d".repeat(40) }] },
    ...Array.from({ length: 10 }, (_, i) => ({ tokenSymbol: `X${i}`, tokenBid: "1", tokenAsk: "1.01", deployments: [{ chainId: 4663, contractAddress: "0x" + String(i).repeat(40) }, { chainId: 1, contractAddress: "0x" + "e".repeat(40) }] })),
  ],
});
const fake = (spy) => async () => ({ ok: true, json: async () => body(spy) });

test("a frozen price is never used: a trade only counts while the stock market is moving", async () => {
  const q = new Quotes({ fetch: fake(700) }), t = Math.floor(Date.now() / 1000);
  await q.poll(t - 120); assert.equal(q.at(NVDA, t - 120), null, "one read cannot tell open from closed");
  await q.poll(t - 60); assert.equal(q.at(NVDA, t - 60), null, "nothing moved: the market is closed");
  q.fetch = fake(701); await q.poll(t);
  assert.deepEqual(q.at(NVDA, t), { bid: 100, ask: 100.1, symbol: "NVDA" });
  assert.deepEqual(q.at(NVDA, t + 59 - (t % 60) + 60), { bid: 100, ask: 100.1, symbol: "NVDA" }, "the minute before also counts");
  assert.equal(q.at(TSLA, t), null, "a halted stock says nothing");
  assert.equal(q.at("0x" + "d".repeat(40), t), null, "an ask below the bid is thrown away");
  assert.equal(q.latest.has("0x" + "e".repeat(40)), false, "only Robinhood Chain addresses");
});

test("worse than the stock is positive both ways", () => {
  const q = { bid: 100, ask: 100.1 };
  assert.ok(Math.abs(vsStock(true, 100.2, q) - 9.99) < 0.01, "paid above the ask");
  assert.ok(vsStock(true, 100, q) < 0, "paid below the ask");
  assert.ok(Math.abs(vsStock(false, 99.9, q) - 10.01) < 0.01, "sold below the bid");
  assert.ok(vsStock(false, 100.5, q) < 0, "sold above the bid");
});

test("too few tokens is an error, not an empty market", async () => {
  const q = new Quotes({ fetch: async () => ({ ok: true, json: async () => ({ quotes: [] }) }) });
  await assert.rejects(q.poll(), /only 0 tokens/);
  q.fetch = async () => ({ ok: false, status: 503 }); await assert.rejects(q.poll(), /HTTP 503/);
});

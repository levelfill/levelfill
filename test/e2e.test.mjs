import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startLocal, START_USDG, TERMS } from "../offchain/local.mjs";
import { ASK, BID, amountOf, buildDay, exposureOf } from "../offchain/chain.mjs";
import { errorName, Store } from "../offchain/book.mjs";
import { Maker } from "../offchain/maker.mjs";

const E = 10n ** 18n, VIP = { apiKey: "demo-vip-key" }, end = (s) => (s + 1) * 60;
const near = (a, b, d = 2n) => assert.ok((a > b ? a - b : b - a) <= d, `${a} is not close to ${b}`);
let net, dir;
before(async () => { dir = mkdtempSync(join(tmpdir(), "mfn-")); net = await startLocal(); });
after(async () => { await net?.stop(); rmSync(dir, { recursive: true, force: true }); });

const close = async (s) => { await net.warp(end(s) + 600); await net.keeper.tick(); };
const spent = async (t) => START_USDG - (await net.usdgOf(t.book.me));
const buy = async (t, size, side = ASK) => { const q = await t.quote(side, size); await t.fill(q); return q; };
const best = async (s, side = ASK) => (await net.maker.book.slot(net.maker.book.me, s, side)).best;
const open = async () => { assert.deepEqual(await net.maker.tick(), []); return net.nextSlot(); };

test("a VIP fill lowers the price of everyone who bought that minute", async () => {
  const retail = []; for (let i = 0; i < 5; i++) retail.push(await net.taker());
  const vip = await net.taker(VIP), s = await open();
  for (const t of retail) assert.equal((await buy(t, 2n * E)).depth, 10);
  const q = await buy(vip, 2n * E); assert.equal(q.depth, 40); assert.equal(q.slot, s);
  await close(s);
  for (const t of retail) { assert.ok((await t.tick()).rebate > 0n); near(await spent(t), q.price); }
  assert.equal((await net.maker.book.maker(net.maker.book.me)).locked, 0n);
});

test("a VIP quote that was never filled is disclosed by an honest maker, and earns nobody a bounty", async () => {
  const retail = await net.taker(), vip = await net.taker(VIP), s = await open();
  await buy(retail, 3n * E); const q = await vip.quote(ASK, 3n * E);
  await net.maker.tick(); assert.equal(await best(s), 10, "never disclosed while the minute is open");
  await net.warp(end(s) + 2); assert.deepEqual(await net.maker.tick(), []); assert.equal(await best(s), 40);
  await net.warp(end(s) + 70); await vip.tick(); await close(s); await retail.tick();
  near(await spent(retail), q.price); assert.equal((await vip.tick()).bounty, 0n); assert.equal(await spent(vip), 0n);
});

test("a maker that hides it is caught by the VIP's SDK, also after a restart", async () => {
  const path = join(dir, "vip.json"), retail = await net.taker(), vip = await net.taker({ ...VIP, storePath: path }), s = await open();
  net.maker.disclose = false;
  await buy(retail, 5n * E); const q = await vip.quote(ASK, 5n * E);
  await net.warp(end(s) + 30); await net.maker.tick(); await vip.tick(); assert.equal(await best(s), 10, "waits until a report pays");
  vip.store = new Store(path); await net.warp(end(s) + 61); const { bounty } = await vip.tick(); assert.equal(await best(s), 40);
  await close(s); const { rebate } = await retail.tick();
  near((await spent(retail)) + bounty, q.price); near(bounty, rebate / 11n); assert.ok(bounty > 0n);
  net.maker.disclose = true; net.maker.deepest.data = {};
});

test("the sell side pays sellers more", async () => {
  const retail = await net.taker(), vip = await net.taker(VIP), s = await open();
  const a = await buy(retail, 2n * E, BID), b = await buy(vip, 2n * E, BID); assert.ok(b.price > a.price);
  await close(s); near(a.price + (await retail.tick()).rebate, b.price);
});

test("the SDK refuses every altered answer", async () => {
  const t = await net.taker(); await open();
  const q = await t.quote(ASK, E), real = { ...q, size: q.size.toString(), price: q.price.toString() }, other = buildDay(new Uint8Array(32).fill(1), q.leaf.day, TERMS), m = q.leaf.minute;
  await t.check(real, ASK, E);
  const altered = {
    taker: { taker: net.aapl }, "no taker": { taker: undefined }, nonce: { nonce: BigInt(q.nonce) + 1n }, "no signature": { signature: undefined }, "bad signature": { signature: "0x" + "11".repeat(65) },
    maker: { maker: net.aapl }, "no maker": { maker: undefined }, price: { price: String(q.price - 1n) }, size: { size: "5" }, side: { side: BID }, depth: { depth: q.depth + 1 }, slot: { slot: q.slot + 1 },
    spread: { leaf: { ...q.leaf, spreadAskBps: 1 } }, tree: { leaf: other.leaves[m], proof: other.proof(m) }, "short proof": { proof: q.proof.slice(1) }, "no proof": { proof: undefined }, junk: { preimage: "zz" }, "no leaf": { leaf: undefined },
  };
  for (const [why, change] of Object.entries(altered)) await assert.rejects(t.check({ ...real, ...change }, ASK, E), /quote refused/, why);
});

test("the API refuses bad input, wrong keys and sizes it cannot honour", async () => {
  await open();
  const who = { taker: net.aapl }, post = async (body, headers = {}) => (await fetch(net.url + "/quote", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers })).status;
  assert.equal(await post({ side: "buy", size: "1000", ...who }), 200);
  for (const b of ["{", { side: "buy", size: "1000" }, { side: "buy", size: "1000", taker: "0x1" }, "null", {}, { side: "buy", size: 5 }, { side: "buy", size: "-1" }, { side: "up", size: "1" }, { side: "buy", size: "9".repeat(40) }]) assert.equal(await post(b), 400);
  assert.equal(await post({ side: "buy", size: "1" }, { "x-api-key": "guess" }), 401);
  assert.equal(await post("x".repeat(5000)), 413);
  assert.equal(await post({ side: "buy", size: (44n * E).toString(), ...who }), 409);
  assert.equal((await fetch(net.url + "/quote")).status, 405); assert.equal((await fetch(net.url + "/")).status, 404);
});

test("local price and exposure match the contract to the last unit", async () => {
  const t = await net.taker(), s = await open(), q = await buy(t, 7n * E + 13n), { me } = net.maker.book;
  for (const side of [ASK, BID]) for (const d of [0, 1, 33, 64]) for (const size of [1n, 999_999_937n, 7n * E + 13n])
    assert.equal(amountOf(side, q.leaf, q.ref, d, size), await net.maker.book.read("quoteAmount", [me, side, q.leaf, d, size]));
  assert.equal((await t.book.slot(me, s, ASK)).exposure, exposureOf(q.leaf, q.ref, q.depth, q.size));
});

test("a restarted maker keeps its duty to disclose, and refuses changed terms", async () => {
  const { book, master, refFor, depthFor } = net.maker, options = { book, master, terms: TERMS, refFor, depthFor, storePath: join(dir, "maker.json") };
  const first = new Maker(options), t = await net.taker(); await first.tick(); const s = await net.nextSlot();
  await buy(t, E); await first.quote({ side: ASK, size: E, tier: "vip", taker: t.book.me });
  await net.warp(end(s) + 1); assert.deepEqual(await new Maker(options).tick(), []); assert.equal(await best(s), 40);
  const [error] = await new Maker({ ...options, terms: { ...TERMS, spreadAskBps: 10 } }).tick(); assert.match(error.message, /another root/);
});

test("a quote from a finished minute cannot be filled", async () => {
  const t = await net.taker(); await open(); const q = await t.quote(ASK, E); await net.nextSlot();
  await assert.rejects(t.fill(q), (e) => errorName(e) === "WrongSlot");
});

test("a deep quote cannot cost the maker more than its limit on earlier sales", async () => {
  const retail = await net.taker(), vip = await net.taker(VIP); await open(); net.maker.maxGiveback = 5_000_000n;
  try { await buy(retail, 20n * E); const q = await vip.quote(ASK, 1n); assert.ok(q.depth > 10 && q.depth < 40, `depth ${q.depth}`); assert.ok((q.ref * 20n * BigInt(q.depth - 10) * 12n) / 100_000n <= 5_000_000n); } finally { net.maker.maxGiveback = 50_000_000n; }
});

test("it keeps working across midnight", async () => {
  const t = await net.taker(), day = Math.floor((await net.maker.book.now()) / 86400) + 1; assert.deepEqual(await net.maker.tick(), []);
  await net.warp(day * 86400 - 100); assert.deepEqual(await net.maker.tick(), []);
  await net.warp(day * 86400 + 2); const q = await buy(t, E); assert.equal(q.leaf.day, day); assert.equal(q.leaf.minute, 0);
});

// Golden cases for the page's API: the answer is compared with prices worked out here from scratch, in plain fractions.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyQuote } from "../offchain/chain.mjs";

const PORT = 3491, U = `http://127.0.0.1:${PORT}`; let proc, visitor = 0;
const post = async (path, body, type = "application/json") => { const r = await fetch(U + path, { method: "POST", headers: { "content-type": type, "x-real-ip": `10.0.0.${visitor++ % 250}` }, body: typeof body === "string" ? body : JSON.stringify(body) }); return { code: r.status, body: await r.json() }; };
before(async () => {
  proc = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], { env: { ...process.env, PORT, DATA_DIR: "data/test", TRADE_HOLD_MS: "4000" }, stdio: "ignore" });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(U + "/health")).ok) return; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); } throw new Error("the server did not start");
});
after(() => proc.kill());

const CASES = [
  [[10, 6, 14, 9, 40], 1], [[0, 0, 0, 0, 0], 1], [[64, 64, 64, 64, 64], 5], [[0, 0, 0, 0, 64], 5], [[64, 0, 0, 0, 0], 5], [[0, 1, 0, 0, 0], 1], [[63, 64, 63, 64, 63], 3], [[5, 4, 3, 2, 1], 2],
  [[32, 32, 32, 32, 33], 4], [[10, 20, 30, 40, 50], 3], [[1, 64, 1, 64, 1], 1], [[17, 23, 5, 61, 2], 5],
].flatMap(([depths, shares]) => [{ depths, shares, unused: false }, { depths, shares, unused: true }]);

for (const c of CASES) test(`${c.depths.join(",")} x${c.shares}${c.unused ? ", cheapest walks away" : ""}`, async () => {
  const { code, body: r } = await post("/api/run", c); assert.equal(code, 200);
  const best = Math.max(...c.depths), leaver = c.unused ? c.depths.indexOf(best) : -1, left = c.depths.filter((_, i) => i !== leaver), ref = Number(r.ref), at = (d) => (ref * c.shares * (10040 - d)) / 10000;
  const near = (a, b, what) => assert.ok(Math.abs(Number(a) - b) <= 3, `${what}: ${a} is not ${b}`);
  assert.equal(r.best, best); assert.equal(r.before, Math.max(...left));
  const share = c.unused ? 0.1 * (at(Math.max(...left)) - at(best)) : 0; // half of the dealer's fine, split between the buyers
  r.buyers.forEach((b, i) => { assert.equal(b.bought, i !== leaver); if (b.bought) { near(b.paid, at(c.depths[i]), "paid"); near(b.final, at(best) - share, "final"); near(b.refund, at(c.depths[i]) - at(best) + share, "refund"); assert.equal(Number(b.paid) - Number(b.refund), Number(b.final)); } });
  near(r.bounty, c.unused ? 0.1 * left.length * (at(Math.max(...left)) - at(best)) : 0, "bonus");
  assert.ok(r.quotes.every((q) => verifyQuote({ ...q, root: r.root, side: 0 })));
});
test("every trick is refused", async () => { for (const [kind, error] of Object.entries({ forge: "BadPreimage", terms: "BadProof", reprice: "TooLate", bond: "BondTooSmall", bonus: undefined })) { const { body } = await post("/api/cheat", { kind }); assert.equal(body.refused, true, kind); assert.equal(body.error, error); } });
test("bad requests are refused and do not disturb the next run", async () => {
  for (const b of ["{", "null", "[]", {}, { depths: [1, 2, 3, 4], shares: 1, unused: false }, { depths: [1, 2, 3, 4, 65], shares: 1, unused: false }, { depths: [1, 2, 3, 4, 1.5], shares: 1, unused: false }, { depths: [1, 2, 3, 4, "5"], shares: 1, unused: false }, { depths: [1, 2, 3, 4, 5], shares: 6, unused: false }, { depths: [1, 2, 3, 4, 5], shares: 1 }]) assert.equal((await post("/api/run", b)).code, 400);
  assert.equal((await post("/api/cheat", { kind: "__proto__" })).code, 400); assert.equal((await post("/api/run", "{}", "text/plain")).code, 415); assert.equal((await post("/api/event", { name: "x" })).code, 400);
  assert.equal((await fetch(U + "//")).status, 400);
  for (const p of ["/../server.mjs", "/..%2fserver.mjs", "/%2e%2e/package.json", "/vendor/../package.json", "/data/price.json", "/%"]) assert.equal((await fetch(U + p)).status, 404, p);
  assert.equal((await post("/api/run", { depths: [1, 2, 3, 4, 5], shares: 1, unused: false })).code, 200);
});
test("one visitor cannot fill the line", async () => {
  const one = () => fetch(U + "/api/run", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.9.9.9" }, body: JSON.stringify({ depths: [1, 2, 3, 4, 5], shares: 1, unused: false }) }).then((r) => r.status);
  const [codes, other] = await Promise.all([Promise.all(Array.from({ length: 10 }, one)), post("/api/run", { depths: [1, 2, 3, 4, 5], shares: 1, unused: false })]); assert.equal(codes.filter((c) => c === 200).length, 3); assert.equal(other.code, 200);
});
test("12 people at once: everyone gets an answer or a clear 'busy'", async () => {
  const all = await Promise.all(Array.from({ length: 12 }, () => post("/api/run", { depths: [9, 8, 7, 6, 50], shares: 1, unused: true }))); assert.ok(all.every((r) => r.code === 200 || r.code === 503)); assert.ok(all.filter((r) => r.code === 200).length >= 8); assert.ok(all.every((r) => r.code !== 200 || r.body.best === 50));
});
test("tricks leave nothing locked in the deposit", async () => {
  const locked = []; for (let i = 0; i < 6; i++) { locked.push((await post("/api/cheat", { kind: "bond" })).body.locked); await post("/api/cheat", { kind: "bonus" }); }
  assert.ok(Number(locked[0]) > 0); assert.ok(Number(locked.at(-1)) <= Number(locked[0]) * 1.05, `locked grew: ${locked}`);
});

// A wallet purchase holds the test chain: strangers can neither read it, nor move the clock under it, nor fill the line.
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
const as = async (ip, path, body) => { const r = await fetch(U + path, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip }, body: JSON.stringify(body) }); return { code: r.status, body: await r.json() }; };
test("a held minute belongs to the visitor who opened it", async () => {
  const chain = await (await fetch(U + "/api/chain")).json(), me = privateKeyToAccount(generatePrivateKey()), stranger = privateKeyToAccount(generatePrivateKey());
  assert.equal((await as("10.7.0.1", "/api/trade", { taker: me.address, shares: 1 })).code, 200);
  assert.equal((await as("10.7.0.2", "/api/trade/status", { taker: me.address })).code, 404, "a stranger reads the status");
  const mine = await as("10.7.0.1", "/api/trade/status", { taker: me.address }); assert.equal(mine.code, 200); assert.equal(mine.body.status, "open"); assert.equal(mine.body.ip, undefined);
  const raw = await stranger.signTransaction({ chainId: chain.chainId, to: stranger.address, value: 0n, gas: 21000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 1n, nonce: 0 });
  const sent = await fetch(U + "/rpc", { method: "POST", headers: { "content-type": "application/json", "x-real-ip": "10.7.0.2" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [raw] }) }).then((r) => r.json());
  assert.match(sent.error?.message ?? "", /Someone is buying/, "a stranger's transaction moved the clock during the hold");
  const others = await Promise.all(["10.7.0.3", "10.7.0.4", "10.7.0.5"].map((ip) => as(ip, "/api/trade", { taker: privateKeyToAccount(generatePrivateKey()).address, shares: 1 })));
  assert.ok(others.some((r) => r.code === 503), `nobody was told the line is full: ${others.map((r) => r.code)}`);
});

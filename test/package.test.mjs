// The npm package `levelfill` (packages/levelfill): same math as the contract, and nothing drifts from the copy we test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pkg from "../packages/levelfill/index.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("package chain.mjs is the tested offchain/chain.mjs", () => {
  assert.equal(read("../packages/levelfill/chain.mjs"), read("../offchain/chain.mjs"), "run: cp offchain/chain.mjs packages/levelfill/chain.mjs");
});

test("package ABI is the built contract's ABI", () => {
  const built = JSON.parse(read("../out/MFNBook.sol/MFNBook.json")).abi;
  assert.deepEqual(pkg.bookAbi, built);
});

test("package verifies every quote in the vectors and rejects a tampered one", () => {
  const v = JSON.parse(read("../vectors/day.json"));
  for (const c of v.cases) {
    assert.ok(pkg.verifyQuote({ root: v.root, leaf: c.leaf, proof: c.proof, side: c.side, depth: c.depth, preimage: c.preimage }), `minute ${c.minute} depth ${c.depth}`);
    assert.ok(!pkg.verifyQuote({ root: v.root, leaf: c.leaf, proof: c.proof, side: c.side, depth: c.depth + 1, preimage: c.preimage }));
  }
});

test("package API helpers refuse bad input before any request", () => {
  assert.throws(() => pkg.checkPrice({ token: "0x12", side: "buy", price: 1 }), TypeError);
  assert.throws(() => pkg.checkPrice({ token: "0x" + "1".repeat(40), side: "hold", price: 1 }), TypeError);
  assert.throws(() => pkg.walletTrades("nope"), TypeError);
  assert.equal(pkg.API, "https://levelfill.xyz");
});

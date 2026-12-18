// A quiet site must not break: the local chain's clock may only move when a block is made.
import test from "node:test";
import assert from "node:assert/strict";
import { createTestClient, http } from "viem";
import { foundry } from "viem/chains";
import { startLocal } from "../offchain/local.mjs";

test("the maker still works after the chain sat idle for an hour", async () => {
  const net = await startLocal();
  try {
    const client = createTestClient({ chain: foundry, mode: "anvil", transport: http(net.rpc) });
    for (let i = 0; i < 2; i++) {
      await client.increaseTime({ seconds: 3600 }); // what an hour of wall-clock time does: no block is made
      await net.nextSlot(); await net.warp(Number(await net.maker.book.now()) + 600);
      await client.increaseTime({ seconds: 3600 });
      assert.deepEqual(await net.maker.tick(), []);
    }
  } finally { await net.stop(); }
});

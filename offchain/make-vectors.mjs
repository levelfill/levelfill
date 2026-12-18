// Writes vectors/day.json. The Solidity tests replay it, so both sides are proven to hash the same way.
import { writeFileSync } from "node:fs"; import { buildDay, seedOf, preimage, hex, ASK, BID } from "./chain.mjs";
const master = new Uint8Array(32).fill(7), day = 20500, d = buildDay(master, day, (m) => ({ spreadAskBps: 40 + (m % 3), spreadBidBps: 45, tickBps: 1, capAsk: (10n ** 20n + BigInt(m)).toString(), capBid: (5n * 10n ** 19n).toString() }));
const cases = [[0, ASK, 0], [0, BID, 64], [1, ASK, 64], [777, BID, 10], [1023, ASK, 40], [1024, BID, 1], [1439, ASK, 63], [1439, BID, 33]].map(([minute, side, depth]) => ({ minute, side, depth, preimage: hex(preimage(seedOf(master, day, minute, side), depth)), leaf: d.leaves[minute], proof: d.proof(minute) }));
writeFileSync(new URL("../vectors/day.json", import.meta.url), JSON.stringify({ day, root: d.root, count: cases.length, cases }, null, 1)); console.log("root", d.root, "cases", cases.length);

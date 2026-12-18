// The maker's side of the book: hash chains, daily leaves and proofs. Must match contracts/HashChain.sol and SlotTree.sol.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes, concatBytes } from "@noble/hashes/utils.js";
export const K = 64, MINUTES = 1440, LEVELS = 11, ASK = 0, BID = 1;
export const hex = (b) => "0x" + bytesToHex(b), bytes = (h) => hexToBytes(h.replace(/^0x/, ""));
const word = (n) => { const o = new Uint8Array(32); let v = BigInt(n); if (v < 0n || v >> 256n) throw new Error("not a uint256"); for (let i = 31; v; i--, v >>= 8n) o[i] = Number(v & 255n); return o; };
export const hashN = (x, n) => { for (let i = 0; i < n; i++) x = keccak_256(x); return x; };

/** seed = H(master, day, minute, side). The master never leaves the maker. */
export function seedOf(master, day, minute, side) { if (master.length !== 32) throw new Error("master must be 32 bytes"); return keccak_256(concatBytes(master, word(day), word(minute), word(side))); }
export const tipOf = (seed) => hashN(seed, K);
export function preimage(seed, depth) { if (!Number.isInteger(depth) || depth < 0 || depth > K) throw new Error("depth must be 0 to 64"); return hashN(seed, K - depth); }

export const encodeLeaf = (l) => concatBytes(word(l.day), word(l.minute), bytes(l.tipAsk), bytes(l.tipBid), word(l.spreadAskBps), word(l.spreadBidBps), word(l.tickBps), word(l.capAsk), word(l.capBid));
export const leafHash = (l) => keccak_256(keccak_256(encodeLeaf(l)));

/** terms: { spreadAskBps, spreadBidBps, tickBps, capAsk, capBid }, or a function of the minute. */
export function buildDay(master, day, terms) {
  const leaves = Array.from({ length: MINUTES }, (_, minute) => ({ day, minute, tipAsk: hex(tipOf(seedOf(master, day, minute, ASK))), tipBid: hex(tipOf(seedOf(master, day, minute, BID))), ...(typeof terms === "function" ? terms(minute) : terms) }));
  const levels = [[...leaves.map(leafHash), ...Array(2 ** LEVELS - MINUTES).fill(new Uint8Array(32))]];
  while (levels.at(-1).length > 1) { const b = levels.at(-1); levels.push(Array.from({ length: b.length / 2 }, (_, i) => keccak_256(concatBytes(b[2 * i], b[2 * i + 1])))); }
  return { day, leaves, root: hex(levels.at(-1)[0]), proof: (minute) => { let i = minute; return levels.slice(0, LEVELS).map((l) => { const s = hex(l[i ^ 1]); i >>= 1; return s; }); } };
}
export function verifyQuote({ root, leaf, proof, side, depth, preimage: x }) {
  let node = leafHash(leaf);
  proof.forEach((p, i) => { node = keccak_256((leaf.minute >> i) & 1 ? concatBytes(bytes(p), node) : concatBytes(node, bytes(p))); });
  return proof.length === LEVELS && leaf.minute < MINUTES && hex(node) === root && depth >= 0 && depth <= K && hex(hashN(bytes(x), depth)) === (side === ASK ? leaf.tipAsk : leaf.tipBid);
}

/** Same rounding as MFNBook._amount: the taker pays rounded up, and receives rounded down. */
export function amountOf(side, leaf, ref, depth, size) {
  const UNIT = 10n ** 22n, d = BigInt(depth) * BigInt(leaf.tickBps);
  if (side === ASK) { const a = ref * size * (10_000n + BigInt(leaf.spreadAskBps) - d); return a === 0n ? 0n : (a - 1n) / UNIT + 1n; }
  return (ref * size * (10_000n - BigInt(leaf.spreadBidBps) + d)) / UNIT;
}
/** What the maker signs: this price, for one taker, one size, one use. Must match MFNBook.QUOTE_TYPEHASH. */
export const typedQuote = ({ chainId, book, slot, side, depth, taker, size, nonce }) => ({
  domain: { name: "Levelfill", version: "1", chainId, verifyingContract: book }, primaryType: "Quote",
  types: { Quote: [{ name: "slot", type: "uint256" }, { name: "side", type: "uint8" }, { name: "depth", type: "uint8" }, { name: "taker", type: "address" }, { name: "size", type: "uint96" }, { name: "nonce", type: "uint64" }] },
  message: { slot: BigInt(slot), side, depth, taker, size: BigInt(size), nonce: BigInt(nonce) },
});
/** Worst-case rebate plus fine that a fill locks from the bond. */
export const exposureOf = (leaf, ref, depth, size) => { const a = BigInt(K - depth) * BigInt(leaf.tickBps) * ref * size * 12_000n; return a === 0n ? 0n : (a - 1n) / 10n ** 26n + 1n; };

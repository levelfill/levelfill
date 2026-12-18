// The market maker: posts roots and reference prices, answers quotes, and discloses its own deepest quote.
import { randomBytes } from "node:crypto";
import { isAddress } from "viem";
import { ASK, BID, K, MINUTES, amountOf, buildDay, exposureOf, hex, preimage, seedOf, typedQuote } from "./chain.mjs";
import { SLOT, WINDOW, Store, errorName } from "./book.mjs";

export class Refusal extends Error { constructor(code, message) { super(message); this.code = code; } }

export class Maker {
  /**
   * @param refFor   async (slot) => price in quote units per 1e18 base, or null to stay closed for that minute
   * @param depthFor (tier, side) => 0..64. Not a function of the size: whatever one taker is shown, the whole minute can end up paying.
   * @param maxGiveback the most a single quote may cost in rebates and fines on what was already sold that minute
   * @param disclose false only to simulate a maker that hides its best price
   */
  constructor({ book, master, terms, refFor, depthFor, storePath, maxGiveback = 50_000_000n, refsAhead = 2, minSecondsLeft = 5, disclose = true, log = () => {} }) {
    Object.assign(this, { book, master, terms, refFor, depthFor, maxGiveback, refsAhead, minSecondsLeft, disclose, log });
    this.deepest = new Store(storePath); this.days = new Map(); this.ready = new Set();
  }
  day(n) {
    if (!this.days.has(n)) { this.days.set(n, buildDay(this.master, n, this.terms)); for (const old of this.days.keys()) if (old < n - 1) this.days.delete(old); }
    return this.days.get(n);
  }

  async postRoot(n) {
    if (this.ready.has(n)) return;
    const { root } = this.day(n), onChain = await this.book.read("roots", [this.book.me, BigInt(n)]);
    if (BigInt(onChain) === 0n) { await this.book.send("postRoot", [BigInt(n), root]); this.log(`root posted for day ${n}`); }
    else if (onChain !== root) throw new Error(`day ${n} already has another root on chain: the seed or the terms changed`);
    this.ready.add(n);
  }

  /** Fills every gap in the coming minutes, one transaction per unbroken run. */
  async postRefs(now) {
    const first = Math.floor(now / SLOT) + 1, slots = Array.from({ length: this.refsAhead }, (_, i) => first + i);
    const set = await Promise.all(slots.map((s) => this.book.read("refs", [this.book.me, BigInt(s)])));
    if (set.slice(0, Math.ceil(this.refsAhead / 2)).every((r) => r !== 0n)) return; // half the buffer is left: wait and batch
    let run = [];
    const flush = async () => {
      if (run.length) { await this.book.send("postRefs", [BigInt(run[0].s), run.map((r) => r.ref)]); this.log(`refs posted for ${run.length} minutes`); }
      run = [];
    };
    for (const [i, s] of slots.entries()) { const ref = set[i] === 0n ? await this.refFor(s) : null; if (ref) run.push({ s, ref }); else await flush(); }
    await flush();
  }

  async quote({ side, size, taker, tier = "retail" }) {
    if (!isAddress(taker ?? "")) throw new Refusal(400, "taker must be an address");
    if (side !== ASK && side !== BID) throw new Refusal(400, "side must be 0 (buy) or 1 (sell)");
    if (typeof size !== "bigint" || size <= 0n || size >= 1n << 96n) throw new Refusal(400, "size is out of range");
    const me = this.book.me, now = await this.book.now(), s = Math.floor(now / SLOT), end = (s + 1) * SLOT, n = Math.floor(s / MINUTES), minute = s % MINUTES;
    if (end - now < this.minSecondsLeft) throw new Refusal(503, "this minute is closing, ask again in a few seconds");
    if (!this.ready.has(n)) throw new Refusal(503, "no prices are committed for today yet");
    const [ref, slot, m] = await Promise.all([this.book.read("refs", [me, BigInt(s)]), this.book.slot(me, s, side), this.book.maker(me)]);
    if (ref === 0n) throw new Refusal(503, "closed for this minute");
    const day = this.day(n), leaf = day.leaves[minute], key = `${s}:${side}`, known = Math.max(slot.best, this.deepest.data[key] ?? 0);
    // A deep quote can be reported without being filled, so its cost on the earlier sales is capped here.
    const cost = (d) => (BigInt(leaf.tickBps) * ref * (BigInt(d) * slot.size - slot.depthSize) * 12n) / 10n ** 23n;
    let depth = Math.min(K, Math.max(0, this.depthFor(tier, side))); while (depth > known && cost(depth) > this.maxGiveback) depth--;
    const price = amountOf(side, leaf, ref, depth, size);
    if (slot.size + size > BigInt(side === ASK ? leaf.capAsk : leaf.capBid)) throw new Refusal(409, "over the size left for this minute");
    if (side === ASK ? m.base < size : m.quote < price) throw new Refusal(409, "not enough inventory");
    if (m.bond - m.locked < exposureOf(leaf, ref, depth, size)) throw new Refusal(409, "not enough free bond");
    const x = hex(preimage(seedOf(this.master, n, minute, side), depth));
    // On disk before the quote leaves: after a crash the maker must still know what it has to disclose.
    if (!(this.deepest.data[key] >= depth)) { this.deepest.data[key] = depth; this.deepest.save(); }
    const nonce = BigInt("0x" + randomBytes(8).toString("hex")), { account } = this.book.walletClient;
    const signature = await this.book.walletClient.signTypedData({ account, ...typedQuote({ chainId: this.book.chainId, book: this.book.address, slot: s, side, depth, taker, size, nonce }) });
    return { maker: me, slot: s, side, depth, preimage: x, taker, nonce, signature, leaf, proof: day.proof(minute), size, price, expires: end };
  }

  /** Right after a minute closes, and never during it: a deep preimage shown early could be used to fill up to the cap. */
  async discloseOwn(now) {
    if (!this.disclose) return;
    for (const [key, depth] of Object.entries(this.deepest.data)) {
      const [s, side] = key.split(":").map(Number), end = (s + 1) * SLOT;
      if (now < end) continue;
      if (now < end + WINDOW) {
        const slot = await this.book.slot(this.book.me, s, side);
        if (slot.size > 0n && slot.best < depth) {
          const x = hex(preimage(seedOf(this.master, Math.floor(s / MINUTES), s % MINUTES, side), depth));
          try { await this.book.send("reportBest", [this.book.me, BigInt(s), side, depth, x]); this.log(`disclosed depth ${depth} for ${key}`); }
          catch (e) { if (errorName(e) !== "NotDeeper") throw e; } // someone else was first
        }
      } else this.log(`too late to disclose ${key}`);
      delete this.deepest.data[key]; this.deepest.save();
    }
  }

  /** One round of work. Disclosure goes first, and one failure does not stop the other jobs. */
  async tick() {
    const now = await this.book.now(), today = Math.floor(now / 86400), errors = [];
    for (const job of [() => this.discloseOwn(now), () => this.postRoot(today), () => this.postRoot(today + 1), () => this.postRefs(now)])
      try { await job(); } catch (e) { errors.push(e); this.log(`error: ${e.shortMessage ?? e.message}`); }
    return errors;
  }
}

// The taker's SDK. It trusts nothing the API says: every quote is checked against the chain before use, and every quote is
// kept, so a better price that the maker showed but never disclosed gets reported for the bounty.
import { verifyTypedData } from "viem";
import { ASK, MINUTES, amountOf, typedQuote, verifyQuote } from "./chain.mjs";
import { GRACE, SLOT, WINDOW, Store, errorName, fillArgs } from "./book.mjs";

const isInt = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

export class Taker {
  constructor({ book, api, maker, apiKey, storePath, log = () => {} }) {
    Object.assign(this, { book, api, maker, apiKey, log });
    this.store = new Store(storePath); this.store.data.quotes ??= {}; this.store.data.fills ??= {};
  }

  async quote(side, size) {
    const res = await fetch(new URL("/quote", this.api), {
      method: "POST", headers: { "content-type": "application/json", ...(this.apiKey && { "x-api-key": this.apiKey }) },
      body: JSON.stringify({ side: side === ASK ? "buy" : "sell", size: size.toString(), taker: this.book.me }), signal: AbortSignal.timeout(10_000),
    });
    const q = await res.json();
    if (!res.ok) throw new Error(q.error ?? `the API answered ${res.status}`);
    return this.accept(q, side, size);
  }
  /** Checks a raw answer and keeps it. */
  async accept(q, side, size) {
    const checked = await this.check(q, side, size), key = `${q.slot}:${side}`;
    if (!(this.store.data.quotes[key]?.depth >= q.depth)) { this.store.data.quotes[key] = { depth: q.depth, preimage: q.preimage }; this.store.save(); }
    return checked;
  }

  /** Root, reference price and maker come from the chain or from us, never from the answer. */
  async check(q, side, size) {
    const bad = (why) => { throw new Error(`quote refused: ${why}`); }, l = q.leaf;
    if (q.maker?.toLowerCase() !== this.maker.toLowerCase()) bad("another maker");
    if (q.side !== side || q.size !== size.toString()) bad("not what was asked for");
    if (q.taker?.toLowerCase() !== this.book.me.toLowerCase()) bad("made out to somebody else");
    if (!isInt(q.slot, 2 ** 40) || !isInt(q.depth, 64) || !isInt(l?.day, 2 ** 32 - 1) || !isInt(l?.minute, MINUTES - 1) || l.day * MINUTES + l.minute !== q.slot) bad("malformed minute");
    if (q.slot !== Math.floor((await this.book.now()) / SLOT)) bad("not the current minute");
    const [root, ref] = await Promise.all([this.book.read("roots", [this.maker, BigInt(l.day)]), this.book.read("refs", [this.maker, BigInt(q.slot)])]);
    let ok = false; try { ok = verifyQuote({ root, leaf: l, proof: q.proof, side, depth: q.depth, preimage: q.preimage }); } catch { /* malformed */ }
    if (!ok) bad("the proof does not match the chain");
    if (ref === 0n) bad("no reference price");
    const signed = await verifyTypedData({ address: this.maker, signature: q.signature, ...typedQuote({ chainId: this.book.chainId, book: this.book.address, ...q, size }) }).catch(() => false);
    if (!signed) bad("the dealer did not sign it");
    const price = amountOf(side, l, ref, q.depth, size);
    if (q.price !== price.toString()) bad("the price is not the committed one");
    return { ...q, size, price, ref, verified: true };
  }

  async fill(q) {
    if (!q.verified) throw new Error("only quotes from quote() can be filled");
    await this.book.approve(await this.book.read(q.side === ASK ? "QUOTE" : "BASE"), q.side === ASK ? q.price : q.size);
    const out = await this.book.send("fill", [fillArgs(q), q.price]);
    this.store.data.fills[`${q.slot}:${q.side}`] = true; this.store.save();
    return out;
  }

  /** Reports pay only after GRACE, so wait for it. Then report every quote that beats what the chain knows. */
  async autoReport(now) {
    for (const [key, { depth, preimage }] of Object.entries(this.store.data.quotes)) {
      const [s, side] = key.split(":").map(Number), end = (s + 1) * SLOT;
      if (now < end + GRACE) continue;
      if (now < end + WINDOW) {
        const slot = await this.book.slot(this.maker, s, side);
        if (slot.size > 0n && slot.best < depth)
          try { await this.book.send("reportBest", [this.maker, BigInt(s), side, depth, preimage]); this.log(`reported depth ${depth} for ${key}`); }
          catch (e) { if (errorName(e) !== "NotDeeper") throw e; }
      }
      delete this.store.data.quotes[key]; this.store.save();
    }
  }

  /** Collects rebates that are final, and any bounty. */
  async collect() {
    const got = { rebate: 0n, bounty: 0n };
    for (const key of Object.keys(this.store.data.fills)) {
      const [s, side] = key.split(":").map(Number);
      if (!(await this.book.slot(this.maker, s, side)).finalized) continue;
      try { got.rebate += (await this.book.send("claimRebate", [this.maker, BigInt(s), side, this.book.me])).result; }
      catch (e) { if (errorName(e) !== "NothingToClaim") throw e; } // someone already claimed it for us
      delete this.store.data.fills[key]; this.store.save();
    }
    if ((await this.book.read("bounties", [this.book.me])) > 0n) got.bounty = (await this.book.send("claimBounty", [])).result;
    return got;
  }
  async tick() { await this.autoReport(await this.book.now()); return this.collect(); }
}

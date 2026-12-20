// Robinhood's published price for each stock token on Robinhood Chain: the stock's own bid and ask, already multiplied by
// the token's dividend multiplier. Read once a minute. Kept for the last 40 minutes, so each Arcus trade (read every few
// minutes) can be set against the stock's price in the minute it happened.
const URL = "https://api.robinhood.com/rhj/prices", CHAIN_ID = 4663, KEEP_MINUTES = 40, STALE = 600;
// The stock market is open 24 hours a day, 5 days a week. When it is closed, the published price stays at the last close,
// so a token's chain price can drift away from it without anyone overpaying. The busiest quotes moving is the sign it is open.
const PULSE = ["SPY", "QQQ", "NVDA", "TSLA", "AAPL"];

export class Quotes {
  constructor({ log = () => {}, fetch = globalThis.fetch } = {}) {
    Object.assign(this, { log, fetch }); this.minutes = new Map(); this.latest = new Map(); this.read = 0; this.moved = 0; this.pulse = "";
  }
  async poll(now = Date.now() / 1000) {
    const r = await this.fetch(URL, { headers: { accept: "application/json", "user-agent": "levelfill.xyz" }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`stock prices: HTTP ${r.status}`);
    const map = new Map();
    for (const q of (await r.json()).quotes ?? []) {
      const bid = Number(q.tokenBid), ask = Number(q.tokenAsk);
      if (!(bid > 0 && ask >= bid && ask / bid < 1.2) || q.isTradingHalt) continue; // a halted stock or a broken quote says nothing
      for (const d of q.deployments ?? []) if (d.chainId === CHAIN_ID && /^0x[0-9a-fA-F]{40}$/.test(d.contractAddress)) map.set(d.contractAddress.toLowerCase(), { bid, ask, symbol: String(q.tokenSymbol ?? "").slice(0, 16) });
    }
    if (map.size < 10) throw new Error(`stock prices: only ${map.size} tokens`);
    const pulse = PULSE.map((s) => [...map.values()].find((q) => q.symbol === s)).map((q) => q && `${q.bid}/${q.ask}`).join(",");
    if (this.pulse && pulse !== this.pulse) this.moved = now; // the first read alone cannot tell open from closed
    this.pulse = pulse; this.latest = map; this.read = now;
    const minute = Math.floor(now / 60); this.minutes.set(minute, { live: this.live, map });
    for (const m of this.minutes.keys()) if (m < minute - KEEP_MINUTES) this.minutes.delete(m);
  }
  /** Whether the published prices are moving: the stock market is open and the prices were read in the last 3 minutes. */
  get live() { const now = Date.now() / 1000; return now - this.read < 180 && now - this.moved < STALE; }
  /** The stock's price for a token in the minute of a trade (or the minute before), if the market was open then. */
  at(token, ts) {
    for (const m of [Math.floor(ts / 60), Math.floor(ts / 60) - 1]) { const s = this.minutes.get(m); if (s) return s.live ? s.map.get(token) ?? null : null; }
    return null;
  }
  now(token) { return this.latest.get(token) ?? null; }
}

/** How much worse than the stock's own price a trade was, in basis points: a purchase against the ask, a sale against the bid.
 * Positive means worse than the stock, negative means better. */
export const vsStock = (buying, price, q) => (buying ? price / q.ask - 1 : q.bid / price - 1) * 1e4;

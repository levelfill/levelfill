// Follows the fills of Arcus's request-for-quote contract on Robinhood Chain (read only), and finds minutes in which
// several people traded the same token in the same direction. Keeps the last 7 days.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { parseAbiItem } from "viem";
import { vsStock } from "./quotes.mjs";

const EXECUTOR = "0x73318E03ba5293Ae754D377868F60949E0a7475A", TOPIC = "0x811a1093257d19f2157af705ca123673a523e19058164b0b471eca0991ef044f", USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const KEEP = 7 * 86400, RANGE = 9_000n, word = (d, i) => d.slice(2 + i * 64, 66 + i * 64), address = (s) => "0x" + s.slice(-40).toLowerCase();
export const ERC20_SYMBOL = [parseAbiItem("function symbol() view returns (string)")];
/** A fill against USDG as one trade: which token, which way, dollars, and dollars per token. Anything else is skipped. */
const trade = (f) => {
  const buying = f.sell === USDG; if (buying === (f.buy === USDG)) return null;
  const usd = Number(buying ? f.sellAmt : f.buyAmt) / 1e6, units = Number(buying ? f.buyAmt : f.sellAmt) / 1e18;
  if (!(usd > 0 && units > 0)) return null;
  const price = usd / units, q = f.qa ? { bid: f.qb, ask: f.qa } : null, stock = q ? vsStock(buying, price, q) : null;
  // stock: how much worse than the stock's own price, in basis points; over: the dollars that was, when it was worse
  return { taker: f.taker, token: buying ? f.buy : f.sell, buying, usd, price, ts: f.ts, tx: f.tx, q, stock, over: stock > 0 ? (buying ? usd * stock / (1e4 + stock) : usd * stock / 1e4) : 0 }; // paid above the ask, or got less than the bid
};
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
/** How a set of trades compares with the stock's own price, counting only trades made while the stock market was open. */
const stockStats = (ts) => {
  const q = ts.filter((t) => t.q); if (!q.length) return { trades: 0 };
  const usd = q.reduce((s, t) => s + t.usd, 0), over = q.reduce((s, t) => s + t.over, 0), worst = q.reduce((w, t) => (t.stock > w.stock ? t : w));
  return { trades: q.length, usd: Math.round(usd), medianBps: +median(q.map((t) => t.stock)).toFixed(2), weightedBps: +((q.reduce((s, t) => s + t.usd * t.stock, 0) / usd)).toFixed(2), over: +over.toFixed(2), far: q.filter((t) => t.stock > 50).length, worst: { bps: +worst.stock.toFixed(2), usd: worst.usd, tx: worst.tx, token: worst.token } };
};

export class Arcus {
  constructor({ client, file, seed, tokens, quotes = null, log = () => {} }) {
    Object.assign(this, { client, file, log, quotes }); this.symbols = tokens;
    try { this.data = JSON.parse(readFileSync(file, "utf8")); }
    catch { const fills = seed.map(({ ts, block, tx, taker, sell, buy, sellAmt, buyAmt }) => ({ ts, block, tx, taker, sell, buy, sellAmt, buyAmt })); this.data = { next: Math.max(...fills.map((f) => f.block)) + 1, upTo: Math.max(...fills.map((f) => f.ts)), fills }; }
    this.summary = this.summarize();
  }
  async update(maxRanges = 12) {
    const head = await this.client.getBlock(); let n = maxRanges;
    while (BigInt(this.data.next) <= head.number && n--) {
      const from = BigInt(this.data.next), to = from + RANGE - 1n < head.number ? from + RANGE - 1n : head.number;
      const logs = await this.client.request({ method: "eth_getLogs", params: [{ address: EXECUTOR, topics: [TOPIC], fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) }] });
      const t0 = Number((await this.client.getBlock({ blockNumber: from })).timestamp), t1 = Number((await this.client.getBlock({ blockNumber: to })).timestamp), span = Math.max(1, Number(to - from));
      for (const l of logs) { // the chain makes about 9 blocks a second, so the time inside a range is read off a straight line
        const block = parseInt(l.blockNumber, 16);
        const f = { ts: t0 + ((block - Number(from)) * (t1 - t0)) / span, block, tx: l.transactionHash, taker: address(l.topics[3]), sell: address(word(l.data, 0)), buy: address(word(l.data, 1)), sellAmt: String(BigInt("0x" + word(l.data, 2))), buyAmt: String(BigInt("0x" + word(l.data, 3))) };
        const q = this.quotes?.at(f.sell === USDG ? f.buy : f.sell, f.ts); if (q) Object.assign(f, { qb: q.bid, qa: q.ask }); // the stock's price that minute, if the market was open
        this.data.fills.push(f);
      }
      this.data.next = Number(to) + 1; this.data.upTo = t1; await new Promise((r) => setTimeout(r, 300));
    }
    this.data.fills = this.data.fills.filter((f) => f.ts > this.data.upTo - KEEP); this.summary = this.summarize();
    for (const w of [this.summary.widest]) if (w && !w.symbol) { w.symbol = this.symbols[w.token] = await this.client.readContract({ address: w.token, abi: ERC20_SYMBOL, functionName: "symbol" }).catch(() => "a token"); }
    writeFileSync(this.file + ".tmp", JSON.stringify(this.data)); renameSync(this.file + ".tmp", this.file);
  }
  /** One wallet's trades, each set against the other people who traded the same token, same way, in the same minute. */
  async wallet(who, since = 0, all = false) {
    who = who.toLowerCase(); const groups = new Map(), mine = [];
    for (const f of this.data.fills) {
      const t = trade(f); if (!t) continue; const key = `${t.token},${t.buying},${Math.floor(f.ts / 60)}`;
      (groups.get(key) ?? groups.set(key, []).get(key)).push(t); if (t.taker === who) mine.push({ ...t, key });
    }
    const rows = mine.map((t) => {
      const others = groups.get(t.key).filter((o) => o.taker !== who), best = others.sort((a, b) => (t.buying ? a.price - b.price : b.price - a.price))[0];
      const worse = best && (t.buying ? best.price < t.price : best.price > t.price), extra = worse ? t.usd * Math.abs(1 - best.price / t.price) : 0;
      return { token: t.token, buying: t.buying, ts: Math.round(t.ts), usd: t.usd, price: t.price, tx: t.tx, others: new Set(others.map((o) => o.taker)).size, best: best?.price ?? null, bestTx: best?.tx ?? null, worse: !!worse, extra, bps: worse ? +(Math.abs(best.price / t.price - 1) * 1e4).toFixed(2) : 0,
        stockPrice: t.q ? (t.buying ? t.q.ask : t.q.bid) : null, stockBps: t.q ? +t.stock.toFixed(2) : null, overStock: t.over };
    });
    const shared = rows.filter((r) => r.others), worse = rows.filter((r) => r.worse), fresh = rows.filter((r) => r.ts > since);
    // shown: the trades that cost the most, against other people that minute or against the stock's own price
    const shown = all ? [...rows].sort((a, b) => a.ts - b.ts) : rows.filter((r) => r.worse || r.overStock > 0).sort((a, b) => Math.max(b.extra, b.overStock) - Math.max(a.extra, a.overStock)).slice(0, 8);
    const quoted = rows.filter((r) => r.stockBps !== null);
    for (const r of shown) r.symbol = await this.symbol(r.token);
    return {
      from: Math.round(this.data.fills.reduce((m, f) => Math.min(m, f.ts), Infinity)), to: Math.round(this.data.upTo), trades: rows.length, volume: rows.reduce((s, r) => s + r.usd, 0), shared: shared.length, worse: worse.length,
      extra: worse.reduce((s, r) => s + r.extra, 0), last: rows.length ? Math.max(...rows.map((r) => r.ts)) : null, rows: shown,
      stock: { trades: quoted.length, usd: quoted.reduce((s, r) => s + r.usd, 0), over: quoted.reduce((s, r) => s + r.overStock, 0), worse: quoted.filter((r) => r.stockBps > 0).length, medianBps: quoted.length ? +median(quoted.map((r) => r.stockBps)).toFixed(2) : null },
      since: since ? { trades: fresh.length, worse: fresh.filter((r) => r.worse).length, extra: fresh.reduce((s, r) => s + r.extra, 0) } : null,
    };
  }
  /** Every token traded against USDG in the last day: volume, last prices each way, and how often same-minute buyers paid differently. */
  async market() {
    const since = this.data.upTo - 86400, by = new Map();
    for (const f of this.data.fills) {
      if (f.ts <= since) continue; const t = trade(f); if (!t) continue;
      const m = by.get(t.token) ?? by.set(t.token, { token: t.token, trades: 0, volume: 0, takers: new Set(), lastBuy: null, lastSell: null, minutes: new Map(), all: [] }).get(t.token);
      m.trades++; m.all.push(t); m.volume += t.usd; m.takers.add(t.taker);
      const side = t.buying ? "lastBuy" : "lastSell"; if (!m[side] || t.ts > m[side].ts) m[side] = { price: t.price, ts: Math.round(t.ts), tx: t.tx, stockBps: t.q ? +t.stock.toFixed(2) : null };
      const key = `${t.buying},${Math.floor(t.ts / 60)}`; (m.minutes.get(key) ?? m.minutes.set(key, { buying: t.buying, trades: [] }).get(key)).trades.push(t);
    }
    const rows = [...by.values()].sort((a, b) => b.volume - a.volume).slice(0, 60);
    for (const m of rows) {
      const gaps = [...m.minutes.values()].filter((g) => new Set(g.trades.map((t) => t.taker)).size > 1).map((g) => { const p = g.trades.map((t) => t.price); return (Math.max(...p) / Math.min(...p) - 1) * 1e4; }).sort((a, b) => a - b);
      const q = this.quotes?.now(m.token);
      Object.assign(m, { quote: q && { bid: q.bid, ask: q.ask }, stock: stockStats(m.all), symbol: await this.symbol(m.token), takers: m.takers.size, shared: gaps.length, medianBps: gaps.length ? +gaps[gaps.length >> 1].toFixed(2) : null, worstBps: gaps.length ? +gaps.at(-1).toFixed(2) : null, volume: Math.round(m.volume) });
      delete m.minutes; delete m.all;
    }
    return { from: Math.round(since), to: Math.round(this.data.upTo), tokens: by.size, live: !!this.quotes?.live, quotesAt: Math.round(this.quotes?.read ?? 0), rows };
  }
  /** What others paid (or got) for one token, one way, in their most recent trades (up to a day back), set against a price
   * someone was offered. The most recent trades, not a whole window: over a day the price itself moves. */
  check(token, buying, price, count = 7) {
    token = token.toLowerCase();
    const ts = this.data.fills.map(trade).filter((t) => t && t.token === token && t.buying === buying && t.ts > this.data.upTo - 86400).sort((a, b) => b.ts - a.ts).slice(0, count);
    const q = this.quotes?.now(token), live = !!this.quotes?.live;
    const stock = q && { bid: q.bid, ask: q.ask, live, vsBps: price ? +vsStock(buying, price, q).toFixed(2) : null, typicalBps: stockStats(this.data.fills.map(trade).filter((t) => t && t.token === token && t.buying === buying)).medianBps ?? null };
    if (!ts.length) return { trades: 0, to: Math.round(this.data.upTo), stock };
    const p = ts.map((t) => t.price).sort((a, b) => a - b), mid = p[p.length >> 1], last = ts[0], minutes = Math.max(1, Math.ceil((this.data.upTo - ts.at(-1).ts) / 60));
    const better = price ? ts.filter((t) => (buying ? t.price < price * (1 - 2e-4) : t.price > price * (1 + 2e-4))).length : null; // within 0.02% counts as the same price, as on the page
    return { trades: ts.length, minutes, low: p[0], median: mid, high: p.at(-1), last: { price: last.price, ts: Math.round(last.ts), tx: last.tx }, better, vsMedianBps: price ? +((price / mid - 1) * 1e4 * (buying ? 1 : -1)).toFixed(2) : null, to: Math.round(this.data.upTo), stock };
  }
  async symbol(token) {
    // A symbol is whatever the token's contract says: keep only short plain ones, so no one can name a token "=HYPERLINK(...)".
    if (!this.symbols[token]) { const s = await this.client.readContract({ address: token, abi: ERC20_SYMBOL, functionName: "symbol" }).catch(() => ""); this.symbols[token] = /^[A-Za-z0-9.\-]{1,16}$/.test(s) ? s : `${token.slice(0, 6)}…${token.slice(-4)}`; }
    return this.symbols[token];
  }
  summarize() {
    const { fills, upTo } = this.data, groups = new Map(); let volume = 0, count = 0, from = Infinity;
    for (const f of fills) {
      const buying = f.sell === USDG; if (buying === (f.buy === USDG)) continue;
      const token = buying ? f.buy : f.sell, usd = Number(buying ? f.sellAmt : f.buyAmt) / 1e6, units = Number(buying ? f.buyAmt : f.sellAmt) / 1e18; if (!(usd > 0 && units > 0)) continue;
      volume += usd; count++; from = Math.min(from, f.ts); const key = `${token},${buying},${Math.floor(f.ts / 60)}`;
      (groups.get(key) ?? groups.set(key, { token, buying, minute: Math.floor(f.ts / 60) * 60, trades: [] }).get(key)).trades.push({ taker: f.taker, price: usd / units, usd, tx: f.tx });
    }
    const shared = [...groups.values()].filter((g) => new Set(g.trades.map((t) => t.taker)).size > 1).map((g) => {
      const sorted = [...g.trades].sort((a, b) => (g.buying ? a.price - b.price : b.price - a.price)), best = sorted[0], worst = sorted.at(-1);
      return { ...g, best, worst, bps: +(Math.abs(worst.price / best.price - 1) * 1e4).toFixed(2) };
    });
    const day = shared.filter((g) => g.minute > upTo - 86400 && g.worst.usd >= 10), top = day.sort((a, b) => b.bps - a.bps)[0];
    return {
      from: Math.round(from), to: Math.round(upTo), fills: count, volume: Math.round(volume), gaps: shared.filter((g) => g.worst.usd >= 10).map((g) => g.bps).sort((a, b) => a - b), // dust trades round into fake gaps
      stock: stockStats(fills.map(trade).filter(Boolean)), stockFrom: Math.round(fills.find((f) => f.qa)?.ts ?? 0) || null,
      widest: top && { symbol: this.symbols[top.token], token: top.token, buying: top.buying, minute: top.minute, people: new Set(top.trades.map((t) => t.taker)).size, bps: top.bps, best: top.best.price, worst: top.worst.price, worstUsd: top.worst.usd, extra: (Math.abs(top.worst.price - top.best.price) / top.worst.price) * top.worst.usd, bestTx: top.best.tx, worstTx: top.worst.tx },
    };
  }
}

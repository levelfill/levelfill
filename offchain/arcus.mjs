// Follows the fills of Arcus's request-for-quote contract on Robinhood Chain (read only), and finds minutes in which
// several people traded the same token in the same direction. Keeps the last 7 days.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { parseAbiItem } from "viem";

const EXECUTOR = "0x73318E03ba5293Ae754D377868F60949E0a7475A", TOPIC = "0x811a1093257d19f2157af705ca123673a523e19058164b0b471eca0991ef044f", USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
const KEEP = 7 * 86400, RANGE = 9_000n, word = (d, i) => d.slice(2 + i * 64, 66 + i * 64), address = (s) => "0x" + s.slice(-40).toLowerCase();
export const ERC20_SYMBOL = [parseAbiItem("function symbol() view returns (string)")];
/** A fill against USDG as one trade: which token, which way, dollars, and dollars per token. Anything else is skipped. */
const trade = (f) => {
  const buying = f.sell === USDG; if (buying === (f.buy === USDG)) return null;
  const usd = Number(buying ? f.sellAmt : f.buyAmt) / 1e6, units = Number(buying ? f.buyAmt : f.sellAmt) / 1e18;
  return usd > 0 && units > 0 ? { taker: f.taker, token: buying ? f.buy : f.sell, buying, usd, price: usd / units, ts: f.ts, tx: f.tx } : null;
};

export class Arcus {
  constructor({ client, file, seed, tokens, log = () => {} }) {
    Object.assign(this, { client, file, log }); this.symbols = tokens;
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
        this.data.fills.push({ ts: t0 + ((block - Number(from)) * (t1 - t0)) / span, block, tx: l.transactionHash, taker: address(l.topics[3]), sell: address(word(l.data, 0)), buy: address(word(l.data, 1)), sellAmt: String(BigInt("0x" + word(l.data, 2))), buyAmt: String(BigInt("0x" + word(l.data, 3))) });
      }
      this.data.next = Number(to) + 1; this.data.upTo = t1; await new Promise((r) => setTimeout(r, 300));
    }
    this.data.fills = this.data.fills.filter((f) => f.ts > this.data.upTo - KEEP); this.summary = this.summarize();
    for (const w of [this.summary.widest]) if (w && !w.symbol) { w.symbol = this.symbols[w.token] = await this.client.readContract({ address: w.token, abi: ERC20_SYMBOL, functionName: "symbol" }).catch(() => "a token"); }
    writeFileSync(this.file + ".tmp", JSON.stringify(this.data)); renameSync(this.file + ".tmp", this.file);
  }
  /** One wallet's trades, each set against the other people who traded the same token, same way, in the same minute. */
  async wallet(who, since = 0) {
    who = who.toLowerCase(); const groups = new Map(), mine = [];
    for (const f of this.data.fills) {
      const t = trade(f); if (!t) continue; const key = `${t.token},${t.buying},${Math.floor(f.ts / 60)}`;
      (groups.get(key) ?? groups.set(key, []).get(key)).push(t); if (t.taker === who) mine.push({ ...t, key });
    }
    const rows = mine.map((t) => {
      const others = groups.get(t.key).filter((o) => o.taker !== who), best = others.sort((a, b) => (t.buying ? a.price - b.price : b.price - a.price))[0];
      const worse = best && (t.buying ? best.price < t.price : best.price > t.price), extra = worse ? t.usd * Math.abs(1 - best.price / t.price) : 0;
      return { token: t.token, buying: t.buying, ts: Math.round(t.ts), usd: t.usd, price: t.price, tx: t.tx, others: new Set(others.map((o) => o.taker)).size, best: best?.price ?? null, bestTx: best?.tx ?? null, worse: !!worse, extra, bps: worse ? +(Math.abs(best.price / t.price - 1) * 1e4).toFixed(2) : 0 };
    });
    const shared = rows.filter((r) => r.others), worse = rows.filter((r) => r.worse), fresh = rows.filter((r) => r.ts > since);
    const shown = [...worse.sort((a, b) => b.extra - a.extra).slice(0, 8)];
    for (const r of shown) r.symbol = await this.symbol(r.token);
    return {
      from: Math.round(this.data.fills.reduce((m, f) => Math.min(m, f.ts), Infinity)), to: Math.round(this.data.upTo), trades: rows.length, volume: rows.reduce((s, r) => s + r.usd, 0), shared: shared.length, worse: worse.length,
      extra: worse.reduce((s, r) => s + r.extra, 0), last: rows.length ? Math.max(...rows.map((r) => r.ts)) : null, rows: shown,
      since: since ? { trades: fresh.length, worse: fresh.filter((r) => r.worse).length, extra: fresh.reduce((s, r) => s + r.extra, 0) } : null,
    };
  }
  async symbol(token) {
    if (!this.symbols[token]) this.symbols[token] = await this.client.readContract({ address: token, abi: ERC20_SYMBOL, functionName: "symbol" }).catch(() => "a token");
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
      from: Math.round(from), to: Math.round(upTo), fills: count, volume: Math.round(volume), gaps: shared.map((g) => g.bps).sort((a, b) => a - b),
      widest: top && { symbol: this.symbols[top.token], token: top.token, buying: top.buying, minute: top.minute, people: new Set(top.trades.map((t) => t.taker)).size, bps: top.bps, best: top.best.price, worst: top.worst.price, worstUsd: top.worst.usd, extra: (Math.abs(top.worst.price - top.best.price) / top.worst.price) * top.worst.usd, bestTx: top.best.tx, worstTx: top.worst.tx },
    };
  }
}

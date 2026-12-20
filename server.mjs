// npm run local -> http://localhost:3490. Every run on the page executes the real contract on a private chain with play money.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { readFile, appendFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import zlib, { brotliCompressSync, gzipSync } from "node:zlib";
import { createPublicClient, http, parseAbi, recoverTransactionAddress } from "viem";
import { startLocal, REF } from "./offchain/local.mjs";
import { ASK, K, amountOf, hex, preimage, seedOf } from "./offchain/chain.mjs";
import { SLOT, WINDOW, GRACE, bookAbi, errorName, fillArgs } from "./offchain/book.mjs";
import { toJson } from "./offchain/api.mjs";
import { Arcus } from "./offchain/arcus.mjs";
import { Quotes } from "./offchain/quotes.mjs";
import { startTestnet } from "./offchain/testnet.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url)), PORT = Number(process.env.PORT ?? 3490), E18 = 10n ** 18n, BUYERS = 5, DATA = join(ROOT, process.env.DATA_DIR ?? "data");
mkdirSync(DATA, { recursive: true });
const log = (m) => console.log(new Date().toISOString(), m);
const load = (f, d) => { try { return JSON.parse(readFileSync(join(DATA, f), "utf8")); } catch { return d; } };

/* ---- live NVDA price: the Chainlink feed on Robinhood Chain, with the last good value as a fallback ---- */
const FEED = "0x321A36e441DfBadA01Aa6f9884F14a344E133D1F";
const mainnet = createPublicClient({ transport: http(process.env.MAINNET_RPC ?? "https://rpc.mainnet.chain.robinhood.com", { timeout: 6_000, retryCount: 2 }) });
let price = load("price.json", { ref: String(REF), updatedAt: 0, live: false });
async function refreshPrice() {
  try {
    const [, answer, , updatedAt] = await mainnet.readContract({ address: FEED, abi: parseAbi(["function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)"]), functionName: "latestRoundData" });
    if (answer <= 0n) throw new Error("the feed has no price");
    price = { ref: String(answer / 100n), updatedAt: Number(updatedAt), live: true }; writeFileSync(join(DATA, "price.json"), JSON.stringify(price));
  } catch (e) { price = { ...price, live: false }; log(`price feed: ${e.shortMessage ?? e.message}`); }
}
await refreshPrice(); setInterval(refreshPrice, 60_000).unref();

/* ---- measured gaps on Arcus, followed live ---- */
const research = (f) => JSON.parse(readFileSync(join(ROOT, "research", f), "utf8"));
// the stock's own price for each token, once a minute; never needed for the page to work, so a failure is only logged
const quotes = new Quotes(); let quoteErrors = 0;
const readQuotes = () => quotes.poll().then(() => { quoteErrors = 0; }, (e) => { if (quoteErrors++ % 30 === 0) log(`stock prices: ${e.message}`); });
await readQuotes(); setInterval(readQuotes, 60_000).unref();
const arcus = new Arcus({ quotes, client: mainnet, file: join(DATA, "arcus.json"), seed: research("arcus-fills-48h.json"), tokens: Object.fromEntries(research("arcus-tokens.json").map((t) => [t.address.toLowerCase(), t.symbol])) });
let following = false;
const follow = async () => { if (following) return; following = true; try { await arcus.update(); } catch (e) { log(`arcus: ${e.shortMessage ?? e.message}`); } finally { following = false; } };
follow(); setInterval(follow, 300_000).unref();

/* ---- Robinhood Chain testnet: off unless data/testnet-keys.json exists (made on the server) ---- */
const testnet = await startTestnet({ dataDir: DATA, refFor: async () => BigInt(price.ref), log }).catch((e) => { log(`testnet: ${e.shortMessage ?? e.message}`); return null; });

/* ---- the private chain ---- */
const CHAIN_ID = Number(process.env.LOCAL_CHAIN_ID ?? 466_390);
const net = await startLocal({ chainId: CHAIN_ID, symbols: ["NVDA", "USDG"], log: () => {}, makerOptions: { refFor: async () => BigInt(price.ref), depthFor: (tier) => (/^\d+$/.test(tier) ? Number(tier) : 10) } });
const { maker } = net, me = maker.book.me, takers = await Promise.all(Array.from({ length: BUYERS }, () => net.taker())), mallory = await net.taker();
const raw = async (t, depth, size) => JSON.parse(toJson(await maker.quote({ side: ASK, size, taker: t.book.me, tier: String(depth) })));
async function prepare() { // keeps the play money flowing, and the next minutes priced
  const m = await maker.book.maker(me);
  if (m.base < 300n * E18) { await net.mint(net.aapl, me, 1_000n * E18); await maker.book.approve(net.aapl, 1_000n * E18); await maker.book.send("depositInventory", [1_000n * E18, 0n]); }
  if (m.bond - m.locked < 1_000_000_000n) { await net.mint(net.usdg, me, 1_000_000_000n); await maker.book.approve(net.usdg, 1_000_000_000n); await maker.book.send("depositBond", [1_000_000_000n]); }
  for (const t of [...takers, mallory]) if (await net.usdgOf(t.book.me) < 100_000_000_000n) await net.mint(net.usdg, t.book.me, 1_000_000_000_000n);
  const [error] = (await maker.tick()).length ? await maker.tick() : []; if (error) throw error; // a second round reads the clock again
}

/** One minute on the contract: quotes, purchases, the report window, closing and refunds. */
async function runMinute({ depths, shares, unused }) {
  const started = performance.now(), size = BigInt(shares) * E18, deepest = depths.indexOf(Math.max(...depths));
  await prepare(); maker.disclose = !unused; const s = await net.nextSlot(), end = (s + 1) * SLOT, buyers = [], quotes = [];
  try {
    for (const [i, t] of takers.entries()) {
      const answer = await raw(t, depths[i], size), q = await t.accept(answer, ASK, size); quotes.push({ leaf: q.leaf, proof: q.proof, depth: q.depth, preimage: q.preimage });
      if (unused && i === deepest) { buyers.push({ depth: q.depth, offered: q.price, bought: false }); continue; }
      const { receipt } = await t.fill(q); buyers.push({ depth: q.depth, paid: q.price, bought: true, tx: receipt.transactionHash, gas: receipt.gasUsed });
    }
    const root = await maker.book.read("roots", [me, BigInt(Math.floor(s / 1440))]), ref = await maker.book.read("refs", [me, BigInt(s)]), before = (await maker.book.slot(me, s, ASK)).best;
    await net.warp(end + GRACE + 1); let bounty = 0n;
    if (unused) { const t = takers[deepest]; await t.autoReport(await t.book.now()); bounty = await t.book.read("bounties", [t.book.me]); if (bounty) await t.book.send("claimBounty", []); }
    await net.warp(end + WINDOW); const closeTx = await close(s), best = (await maker.book.slot(me, s, ASK)).best, leaf = quotes[0].leaf;
    for (const [i, t] of takers.entries()) if (buyers[i].bought) { const { refund, tx } = await claimFor(t, s); Object.assign(buyers[i], { refund, final: buyers[i].paid - refund, refundTx: tx }); }
    // a dealer who hid the best price is fined, and the buyers share half of it: they end a little below the best price
    const { fines } = await maker.book.slot(me, s, ASK), target = amountOf(ASK, leaf, ref, best, size) - fines / BigInt(buyers.filter((b) => b.bought).length), off = buyers.filter((b) => b.bought).map((b) => (b.final > target ? b.final - target : target - b.final)), fair = amountOf(ASK, leaf, ref, best, size), end_ = buyers.find((b) => b.bought).final;
    if (off.some((d) => d > 2n)) throw new Error("a buyer did not end at the best price");
    return { slot: s, shares, unused, ref, priceUpdatedAt: price.updatedAt, priceLive: price.live, before, best, fair, final: end_, fines, buyers, bounty, closeTx, root, quotes, contract: net.address, ms: Math.round(performance.now() - started) };
  } finally { maker.disclose = true; maker.deepest.data = {}; for (const t of takers) t.store.data = { quotes: {}, fills: {} }; }
}

/** Each trick is sent to the contract for real. `error` is the contract's own answer. */
const CHEATS = {
  async forge({ q }) { return refused(() => mallory.book.send("fill", [{ ...q, depth: 60 }, 2n ** 128n])); },
  async terms({ q }) { return refused(() => mallory.book.send("fill", [{ ...q, leaf: { ...q.leaf, spreadAskBps: 1 } }, 2n ** 128n])); },
  async reprice({ s }) { return refused(() => maker.book.send("postRefs", [BigInt(s), [1n]])); },
  async bond({ t, quote }) { await t.fill(quote); const m = await maker.book.maker(me); return { ...(await refused(() => maker.book.send("withdrawBond", [m.bond]))), bond: m.bond, locked: m.locked }; },
  async bonus({ s }) {
    const n = Math.floor(s / 1440), low = await mallory.accept(await raw(mallory, 0, E18), ASK, E18); await mallory.fill(low);
    await mallory.book.send("reportBest", [me, BigInt(s), ASK, 40, hex(preimage(seedOf(maker.master, n, s % 1440, ASK), 40))]);
    const bonus = await mallory.book.read("bounties", [mallory.book.me]); return { refused: bonus === 0n, bonus };
  },
};
async function refused(f) { try { await f(); return { refused: false }; } catch (e) { const error = errorName(e); if (!error) throw e; return { refused: true, error }; } }
async function runCheat(kind) {
  await prepare(); const s = await net.nextSlot(), started = performance.now();
  try { const quote = await mallory.accept(await raw(mallory, 10, E18), ASK, E18); return { kind, ...(await CHEATS[kind]({ s, t: mallory, quote, q: fillArgs(quote) })), ms: Math.round(performance.now() - started) }; }
  finally { await settle(s); maker.deepest.data = {}; mallory.store.data = { quotes: {}, fills: {} }; }
}
// The page relays visitors' transactions, so anyone may finalize a minute or claim a buyer's rebate (it is paid to
// the buyer either way) a moment before the server does. Both are fine: these read the outcome instead of failing.
async function close(s) {
  try { return (await net.asAdmin.send("finalize", [me, BigInt(s), ASK])).receipt.transactionHash; }
  catch (e) { if ((await maker.book.slot(me, s, ASK)).finalized) return null; throw e; }
}
async function claimFor(t, s) {
  const owed = await maker.book.read("pendingRebate", [me, BigInt(s), ASK, t.book.me]);
  try { const { result, receipt } = await t.book.send("claimRebate", [me, BigInt(s), ASK, t.book.me]); return { refund: result, tx: receipt.transactionHash }; }
  catch (e) { if ((await maker.book.read("positions", [me, BigInt(s), ASK, t.book.me]))[2]) return { refund: owed, tx: null }; throw e; }
}
/** Closes a trick's minute so nothing stays locked in the dealer's deposit. */
async function settle(s) {
  try {
    if ((await maker.book.slot(me, s, ASK)).size === 0n) return; await net.warp((s + 1) * SLOT + WINDOW); await close(s);
    try { await mallory.book.send("claimRebate", [me, BigInt(s), ASK, mallory.book.me]); } catch { /* nothing owed */ } try { await mallory.book.send("claimBounty", []); } catch { /* nothing owed */ }
  } catch (e) { log(`settle: ${e.shortMessage ?? e.message}`); }
}

/* ---- a visitor's own wallet: real transactions on the test chain ---- */
// The visitor signs approve, fill and claimRebate. The server only quotes, adds two other buyers to the same minute and
// closes the minute. While the visitor's wallet is open the chain clock is held: no other job can warp it.
const HOLD = Number(process.env.TRADE_HOLD_MS ?? 120_000), trades = new Map(), byIp = new Map(), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const OTHERS = [{ name: "Buyer 2", depth: 4 }, { name: "Buyer 3", depth: 40 }]; // Buyer 3 has a better deal with the dealer
const tradeAbi = bookAbi.filter((x) => ["fill", "claimRebate", "pendingRebate", "positions", "roots", "refs", "used", "Filled", "Claimed"].includes(x.name) || x.type === "error");
const CHAIN = { chainId: CHAIN_ID, name: "Levelfill test chain", rpc: "/rpc", book: net.address, base: net.aapl, usdg: net.usdg, maker: me, abi: tradeAbi };
function startTrade(ip, taker, shares) {
  let tell; const quoted = new Promise((ok, no) => { tell = { ok, no }; });
  const key = taker.toLowerCase(), st = { status: "starting", shares, ip, taker: key }; trades.set(key, st); byIp.set(ip, st);
  fair(ip, async () => {
    const size = BigInt(shares) * E18; let s;
    try {
      await prepare(); await net.gas(taker);
      if (await net.usdgOf(taker) < 2_000_000_000n) await net.mint(net.usdg, taker, 10_000_000_000n); // $10,000 of play money
      s = await net.nextSlot();
      const others = [];
      for (const [i, o] of OTHERS.entries()) { const t = takers[i], q = await t.accept(await raw(t, o.depth, size), ASK, size), { receipt } = await t.fill(q); others.push({ ...o, paid: q.price, tx: receipt.transactionHash }); }
      const quote = JSON.parse(toJson(await maker.quote({ side: ASK, size, taker, tier: "10" })));
      Object.assign(st, { status: "open", slot: s, others, depth: quote.depth, price: quote.price, until: Date.now() + HOLD });
      tell.ok({ quote, others, slot: s, holdMs: HOLD });
      for (const end = Date.now() + HOLD; Date.now() < end && !st.filled && !st.cancel;) { const [bought] = await maker.book.read("positions", [me, BigInt(s), ASK, taker]); if (bought > 0n) st.filled = true; else await sleep(600); }
      st.filled = (await maker.book.read("positions", [me, BigInt(s), ASK, taker]))[0] > 0n; // a purchase may land as it is cancelled
      await net.warp((s + 1) * SLOT + WINDOW); await close(s);
      for (const t of takers.slice(0, OTHERS.length)) try { await t.book.send("claimRebate", [me, BigInt(s), ASK, t.book.me]); } catch { /* someone claimed it for them */ }
      const slot = await maker.book.slot(me, s, ASK);
      Object.assign(st, { status: st.filled ? "closed" : "expired", best: slot.best, fair: amountOf(ASK, quote.leaf, BigInt(await maker.book.read("refs", [me, BigInt(s)])), slot.best, size), owed: st.filled ? await maker.book.read("pendingRebate", [me, BigInt(s), ASK, taker]) : 0n });
    } catch (e) {
      tell.no(e); Object.assign(st, { status: "failed", error: "The test chain did not finish this minute. Nothing was charged that you cannot see in your wallet." }); log(`wallet trade: ${e.shortMessage ?? e.message}`);
      if (s !== undefined) await settle(s);
    } finally { maker.deepest.data = {}; for (const t of takers) t.store.data = { quotes: {}, fills: {} }; setTimeout(() => { if (trades.get(key) === st) trades.delete(key); if (byIp.get(ip) === st) byIp.delete(ip); }, 3_600_000).unref(); }
  }).catch((e) => { tell.no(e); if (st.status === "starting") { trades.delete(key); if (byIp.get(ip) === st) byIp.delete(ip); } });
  return quoted;
}
// Only what a wallet needs. No anvil_* or evm_* methods: nobody but the server moves the clock or mints.
const RPC = new Set(["eth_chainId", "net_version", "web3_clientVersion", "eth_blockNumber", "eth_call", "eth_estimateGas", "eth_gasPrice", "eth_maxPriorityFeePerGas", "eth_feeHistory", "eth_getBalance", "eth_getTransactionCount", "eth_getCode", "eth_getStorageAt", "eth_sendRawTransaction", "eth_getTransactionReceipt", "eth_getTransactionByHash", "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getLogs", "eth_syncing", "eth_accounts"]);
async function relay(msg, ip) {
  const one = async (m) => {
    if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") return { jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "Invalid request" } };
    if (!RPC.has(m.method)) return { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32601, message: `${m.method} is not open on this test chain` } };
    if (m.method === "eth_accounts") return { jsonrpc: "2.0", id: m.id ?? null, result: [] };
    if (m.method === "eth_sendRawTransaction") { const k = `tx${ip}`, n = (hits.get(k) ?? 0) + 1; hits.set(k, n); if (n > 20) return { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32005, message: "Too many transactions this minute" } }; }
    // each transaction mines a block and moves the clock a second, so while a buyer's minute is held only that buyer may send
    if (m.method === "eth_sendRawTransaction" && waiting > 0) {
      const holders = new Set([...trades.values()].filter((t) => t.status === "open").map((t) => t.taker));
      const from = await recoverTransactionAddress({ serializedTransaction: m.params?.[0] }).then((a) => a.toLowerCase(), () => null);
      if (!holders.has(from)) return { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32005, message: "Someone is buying on the test chain right now. Send this again in a minute." } };
    }
    const r = await fetch(net.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: m.id ?? null, method: m.method, params: m.params ?? [] }) });
    return r.json();
  };
  return Array.isArray(msg) ? (msg.length > 20 ? { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch too large" } } : Promise.all(msg.map(one))) : one(msg);
}

/* ---- one job at a time, because the chain has one clock ---- */
let tail = Promise.resolve(), waiting = 0, lastOk = true;
class Busy extends Error {}
const mine = new Map(); // jobs in line per visitor, so one person cannot fill the line
const fair = async (ip, job) => { const n = mine.get(ip) ?? 0; if (n >= 3) throw new Busy(); mine.set(ip, n + 1); try { return await enqueue(job); } finally { const m = mine.get(ip) - 1; if (m) mine.set(ip, m); else mine.delete(ip); } };
const enqueue = (job) => { if (waiting >= 12) throw new Busy(); waiting++; const p = tail.then(job).finally(() => waiting--); p.then(() => { lastOk = true; }, () => { lastOk = false; }); tail = p.catch(() => {}); return p; };
const DEFAULT = { depths: [10, 6, 14, 9, 40], shares: 1, unused: false };
const demo = () => enqueue(() => runMinute(DEFAULT)); // what a new visitor sees first, never somebody else's settings
let latest = await demo(); setInterval(() => demo().then((r) => { latest = r; }, (e) => log(`demo run: ${e.shortMessage ?? e.message}`)), 600_000).unref(); log(`first run took ${latest.ms} ms`);

/* ---- counts only: no addresses, no IPs ---- */
const EVENTS = new Set(["visit", "return_visit", "aha_action", "result_shown", "share_click", "cheat", "wallet_check", "wallet_connect", "wallet_return", "buy_start", "buy_done", "buy_claim", "wallet_link", "wallet_share", "wallet_copy", "wallet_csv"]), counts = load("counts.json", {});
const count = (name) => { const d = new Date().toISOString().slice(0, 10); (counts[d] ??= {})[name] = (counts[d][name] ?? 0) + 1; };
const saveCounts = () => { try { const f = join(DATA, "counts.json"); writeFileSync(f + ".tmp", JSON.stringify(counts)); renameSync(f + ".tmp", f); } catch (e) { log(`counts: ${e.message}`); } }; setInterval(saveCounts, 30_000).unref();

/* ---- http ---- */
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".txt": "text/plain", ".xml": "application/xml", ".webmanifest": "application/manifest+json" };
const HEADERS = { "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "permissions-policy": "camera=(), microphone=(), geolocation=()" };
const NOBLE = /^\/vendor\/(sha3|utils|_u64)\.js$/, hits = new Map(); setInterval(() => hits.clear(), 60_000).unref();
async function asset(path) {
  if (path === "/chain.mjs") return (await readFile(join(ROOT, "offchain/chain.mjs"), "utf8")).replaceAll("@noble/hashes/", "/vendor/");
  if (NOBLE.test(path)) return readFile(join(ROOT, "node_modules/@noble/hashes", path.slice(8)));
  const file = normalize(join(ROOT, "public", path === "/" ? "index.html" : path)); if (!file.startsWith(join(ROOT, "public") + sep)) return null; // the separator keeps a sibling such as public2/ out
  return readFile(file);
}
/** A file as it is sent: each "/x.js?v=…" inside it is rewritten to a hash of x.js as sent, so nobody bumps versions by hand. */
const VERSIONED = /(\/[\w\-./]+\.(?:css|js|mjs|svg|png|webmanifest))\?v=\w+/g, recent = new Map();
async function served(path, depth = 0) {
  const hit = recent.get(path); if (hit && performance.now() - hit.at < 2_000) return hit.data;
  let data = await asset(path);
  if (data !== null && depth < 5 && /\.(html|css|js)$|^\/$/.test(path)) {
    let text = String(data); const hashes = {};
    for (const [, ref] of text.matchAll(VERSIONED)) if (!(ref in hashes)) { const d = await served(ref, depth + 1).catch(() => null); hashes[ref] = d === null ? "0" : createHash("sha1").update(d).digest("hex").slice(0, 10); }
    data = Buffer.from(text.replace(VERSIONED, (_, ref) => `${ref}?v=${hashes[ref]}`));
  }
  if (data !== null) { if (recent.size > 500) recent.clear(); recent.set(path, { at: performance.now(), data }); } // misses are not kept: random paths cannot grow it
  return data;
}
const PAGES = { "/report": "/report.html", "/how": "/how.html", "/market": "/market.html", "/testnet": "/testnet.html" };
const ADDRESS = /^0x[0-9a-fA-F]{40}$/; let marketCache = null; // pages with a clean address
const packed = new Map(), TEXTY = /^(text\/|application\/(json|manifest)|image\/svg)/;
/** Brotli or gzip, made once per version of a file. */
function pack(data, etag, accept = "") {
  const how = /\bbr\b/.test(accept) ? "br" : /\bgzip\b/.test(accept) ? "gzip" : null; if (!how || data.length < 1024) return null;
  const key = how + etag; if (!packed.has(key)) { if (packed.size > 300) packed.clear(); packed.set(key, how === "br" ? brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }) : gzipSync(data, { level: 9 })); }
  return { how, data: packed.get(key) };
}
async function body(req, max = 1024) { let s = ""; for await (const c of req) if (s.length <= max) s += c; if (s.length > max) return null; try { return JSON.parse(s); } catch { return null; } }

/* ---- private problem reports (the page at /report, named by /.well-known/security.txt) ---- */
// Kept in DATA/reports.jsonl for the owner to read on the server. No IP or address is stored; the IP only counts
// sends (5 an hour) and is forgotten. The file stops growing at 5 MB, so a flood cannot fill the disk.
const REPORTS = join(DATA, "reports.jsonl"), reportHits = new Map();
const clean = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max) : "");
async function report(ip, b) {
  if (!b || typeof b !== "object") return [400, { error: "That report is too long or could not be read. Shorten it, or send it in two." }];
  if (clean(b.website, 200)) return [200, {}]; // the hidden field: only a bot fills it, and it is told nothing
  const what = clean(b.what, 4000); if (what.length < 20) return [400, { error: "Say a little more about what happened: at least 20 characters." }];
  const now = Date.now(), recent = (reportHits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= 5) return [429, { error: "That is five reports this hour. Send the rest in an hour, or put them in one." }];
  reportHits.set(ip, [...recent, now]); if (reportHits.size > 10_000) reportHits.clear();
  const size = await stat(REPORTS).then((s) => s.size, () => 0);
  if (size > 5_000_000) { log("report dropped: reports.jsonl is full"); return [503, { error: "We cannot take reports right now. Try again tomorrow." }]; }
  await appendFile(REPORTS, JSON.stringify({ at: new Date(now).toISOString(), what, where: clean(b.where, 200), steps: clean(b.steps, 4000), contact: clean(b.contact, 200) }) + "\n");
  log("report received"); return [200, {}];
}
const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;

const server = createServer(async (req, res) => {
  const json = (code, v) => res.writeHead(code, { ...HEADERS, "content-type": "application/json", "cache-control": "no-store" }).end(toJson(v));
  try {
    let pathname; try { ({ pathname } = new URL(req.url, "http://x")); } catch { return json(400, { error: "Bad address." }); }
    if (pathname === "/health") return json(lastOk ? 200 : 503, { ok: lastOk, price: { live: price.live, updatedAt: price.updatedAt }, waiting });
    if (pathname === "/api/latest") return json(200, latest);
    if (pathname === "/api/gaps") return json(200, arcus.summary);
    if (pathname === "/api/testnet") return json(200, testnet ? testnet.info() : { ready: false, reason: "The testnet is not set up on this server." });
    if (pathname === "/api/market") { // free and open to any site: real Robinhood Chain trades, read only
      if (!marketCache || Date.now() - marketCache.at > 30_000) { const data = arcus.market(); marketCache = { at: Date.now(), data }; data.catch(() => { if (marketCache?.data === data) marketCache = null; }); } // the promise is shared: no stampede
      return res.writeHead(200, { ...HEADERS, "content-type": "application/json", "cache-control": "public, max-age=30", "access-control-allow-origin": "*" }).end(toJson(await marketCache.data));
    }
    if (pathname === "/api/chain") return json(200, CHAIN);
    if (pathname === "/rpc") { // wallets call this from their own background page, so it is open to any origin
      const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
      if (req.method === "OPTIONS") return res.writeHead(204, cors).end();
      if (req.method !== "POST") return json(405, { error: "Use POST." });
      const ip = req.headers["x-real-ip"] ?? req.socket.remoteAddress, k = `rpc${ip}`, n = (hits.get(k) ?? 0) + 1; hits.set(k, n);
      if (n > 1200) return res.writeHead(429, { ...cors, "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "Too many requests, wait a minute" } }));
      let s = ""; for await (const c of req) { s += c; if (s.length > 65_536) return res.writeHead(413, cors).end(); }
      let msg; try { msg = JSON.parse(s); } catch { return res.writeHead(400, { ...cors, "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })); }
      return res.writeHead(200, { ...cors, "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(await relay(msg, ip)));
    }
    if (pathname.startsWith("/api/")) {
      if (req.method !== "POST") return json(405, { error: "Use POST." });
      if (!/^application\/json/.test(req.headers["content-type"] ?? "")) return json(415, { error: "Send JSON." });
      const ip = req.headers["x-real-ip"] ?? req.socket.remoteAddress, // set by nginx; only nginx can reach this port
         // a buyer waiting in line asks for its status about once a second, so that gets its own, larger allowance
         polling = pathname === "/api/trade/status", heavy = pathname === "/api/run" || pathname === "/api/cheat", key = `${polling ? "poll" : heavy}${ip}`, n = (hits.get(key) ?? 0) + 1; hits.set(key, n); if (n > (polling ? 240 : 60)) return json(429, { error: heavy ? "That is a lot of runs. Wait a minute and try again." : "That is a lot of requests from your connection. Wait a minute and try again." });
      const b = await body(req, pathname === "/api/report" ? 24_576 : 1024); // a report of full fields with escaped newlines fits
      if (pathname === "/api/report") return json(...await report(ip, b));
      if (pathname.startsWith("/api/testnet/")) { // a real public chain: every call here spends the server's test ether
        if (!testnet?.info().ready) return json(503, { error: "The testnet is not open yet. Try again soon." });
        if (typeof b?.taker !== "string" || !ADDRESS.test(b.taker)) return json(400, { error: "That is not a wallet address." });
        if (pathname === "/api/testnet/status") return json(200, await testnet.status(b.taker));
        const k = `tn${ip}`, n = (hits.get(k) ?? 0) + 1; hits.set(k, n); if (n > 6) return json(429, { error: "Too many tries this minute. Wait a moment." });
        try {
          if (pathname === "/api/testnet/fund") return json(200, await testnet.fund(b.taker, ip));
          if (pathname === "/api/testnet/quote") { if (!int(b.shares, 1, 5)) return json(400, { error: "Pick 1 to 5 shares." }); return json(200, await testnet.quote(b.taker, b.shares)); }
        } catch (e) { if (e.public) return json(e.status, { error: e.message }); log(`testnet: ${e.shortMessage ?? e.message}`); return json(502, { error: "The testnet did not answer in time. Press again in a minute." }); }
      }
      if (pathname === "/api/price") { // is a price I was offered in line with what others just paid?
        if (typeof b?.token !== "string" || !ADDRESS.test(b.token) || !["buy", "sell"].includes(b.side) || !(typeof b.price === "number" && b.price > 0 && b.price < 1e9)) return json(400, { error: "Pick a token, buy or sell, and a price above zero." });
        return json(200, arcus.check(b.token, b.side === "buy", b.price));
      }
      if (pathname === "/api/event") { if (!EVENTS.has(b?.name)) return json(400, { error: "Unknown event." }); count(b.name); return json(200, {}); }
      if (pathname === "/api/run") {
        if (!Array.isArray(b?.depths) || b.depths.length !== BUYERS || !b.depths.every((d) => int(d, 0, K)) || !int(b.shares, 1, 5) || typeof b.unused !== "boolean") return json(400, { error: "Those prices are out of range." });
        return json(200, await fair(ip, () => runMinute({ depths: b.depths, shares: b.shares, unused: b.unused })));
      }
      if (pathname === "/api/wallet") { // the address is read and dropped, never stored or logged
        if (typeof b?.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(b.address)) return json(400, { error: "That is not a wallet address. It starts with 0x and has 40 more letters and digits." });
        if (b.since !== undefined && !int(b.since, 0, 2 ** 32)) return json(400, { error: "Bad date." });
        return json(200, await arcus.wallet(b.address, b.since ?? 0, b.all === true)); // all: every trade, for the CSV download
      }
      if (pathname === "/api/trade") {
        if (typeof b?.taker !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(b.taker) || !int(b.shares, 1, 5)) return json(400, { error: "Send a wallet address and 1 to 5 shares." });
        // one open minute per wallet and per visitor: a new one closes the old, so nobody can hold the chain clock for long
        const mine = [trades.get(b.taker.toLowerCase()), byIp.get(ip)].filter(Boolean);
        if ([...trades.values()].filter((t) => t.status === "starting" || t.status === "open").length >= 3) return json(503, { error: "Three people are buying right now. Try again in two minutes." }); // nobody can fill the line with holds
        if (mine.some((t) => t.status === "starting")) return json(409, { error: "You are already getting a price. Wait a few seconds." });
        // only the visitor who opened a minute can close it early: anyone else naming that wallet waits for it to end
        if (mine.some((t) => t.status === "open" && t.ip !== ip)) return json(409, { error: "This wallet already has a minute open. Try again in two minutes." });
        for (const t of mine) if (t.status === "open") t.cancel = true; // they said no in their wallet and pressed again
        return json(200, await startTrade(ip, b.taker, b.shares));
      }
      if (pathname === "/api/trade/status") {
        if (typeof b?.taker !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(b.taker)) return json(400, { error: "Send a wallet address." });
        const st = trades.get(b.taker.toLowerCase()); if (!st || st.ip !== ip) return json(404, { error: "No minute for this wallet." }); // only the visitor who opened it
        const { ip: _ip, cancel: _cancel, ...shown } = st; return json(200, { ...shown, waiting }); // never echo who opened it
      }
      if (pathname === "/api/cheat") { if (!Object.hasOwn(CHEATS, b?.kind ?? "")) return json(400, { error: "Unknown trick." }); return json(200, await fair(ip, () => runCheat(b.kind))); }
      return json(404, { error: "Not found." });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return json(405, { error: "Use GET." });
    const page = PAGES[pathname]; let data = null; try { data = await served(page ?? decodeURIComponent(pathname)); } catch { /* not a file */ }
    const missing = data === null; if (missing) data = await served("/404.html");
    const sum = createHash("sha1").update(data), etag = `"${sum.copy().digest("base64url")}"`, type = missing || page || pathname === "/" ? TYPES[".html"] : TYPES[extname(pathname)] ?? "application/octet-stream";
    if (!missing && req.headers["if-none-match"] === etag) return res.writeHead(304, HEADERS).end();
    // a link that names this exact version may be kept for a year; anything else is checked again each time
    const v = new URL(req.url, "http://x").searchParams.get("v"), forever = !missing && (extname(pathname) === ".woff2" || (v && v === sum.digest("hex").slice(0, 10)));
    const zipped = TEXTY.test(type) ? pack(data, etag, req.headers["accept-encoding"]) : null;
    res.writeHead(missing ? 404 : 200, { ...HEADERS, "content-type": type, "cache-control": forever ? "public, max-age=31536000, immutable" : "no-cache", etag, vary: "accept-encoding", ...(zipped && { "content-encoding": zipped.how }) }).end(req.method === "HEAD" ? undefined : zipped?.data ?? data);
  } catch (e) {
    if (e instanceof Busy) return json(503, { error: "Several people are running minutes right now. Try again in a few seconds." });
    log(`error: ${e.shortMessage ?? e.stack}`); if (!res.headersSent) json(500, { error: "The test chain did not answer. Nothing was lost, try again." });
  }
});
server.listen(PORT, "127.0.0.1", () => log(`open http://localhost:${PORT}`));
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, async () => { saveCounts(); server.close(); await net.stop(); process.exit(0); });

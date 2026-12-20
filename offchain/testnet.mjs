// Levelfill on Robinhood Chain testnet: the real public chain and its real clock, with play tokens the server mints.
// The server's wallet (data/testnet-keys.json, made on the server, never sent anywhere) deploys everything once it
// holds test ether, deals as the one dealer, runs a second buyer, closes each minute and pays every refund to the buyer.
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, parseEther, formatEther, hexToBytes, erc20Abi, maxUint256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { artifact, Book, bookAbi, SLOT, WINDOW } from "./book.mjs";
import { Maker } from "./maker.mjs";
import { Taker } from "./taker.mjs";
import { ASK } from "./chain.mjs";
import { TERMS } from "./local.mjs";
import { toJson } from "./api.mjs";

export const RPC = process.env.TESTNET_RPC ?? "https://rpc.testnet.chain.robinhood.com", CHAIN_ID = Number(process.env.TESTNET_CHAIN_ID ?? 46_630);
export const EXPLORER = process.env.TESTNET_EXPLORER ?? "https://explorer.testnet.chain.robinhood.com";
const E18 = 10n ** 18n, USD = 1_000_000n, NEED = parseEther(process.env.TESTNET_MIN_ETH ?? "0.003"), GIFT = parseEther(process.env.TESTNET_GIFT ?? "0.00005"), LOW = GIFT / 3n; // at 0.01 gwei a purchase costs about 0.000003 ETH: this pays for about 15 transactions
const tokenAbi = artifact("PlayToken.sol/PlayToken").abi, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const tradeAbi = bookAbi.filter((x) => ["fill", "claimRebate", "pendingRebate", "positions", "roots", "refs", "used", "Filled", "Claimed"].includes(x.name) || x.type === "error");

export async function startTestnet({ dataDir, refFor, log = () => {} }) {
  const keysFile = join(dataDir, "testnet-keys.json"), stateFile = join(dataDir, "testnet.json");
  if (!existsSync(keysFile)) { log("testnet: no keys, off"); return null; }
  const keys = JSON.parse(readFileSync(keysFile, "utf8"));
  let st; try { st = JSON.parse(readFileSync(stateFile, "utf8")); } catch { st = {}; }
  st.pending ??= []; st.done ??= {}; st.funded ??= {}; st.minted ??= {}; st.day ??= { n: 0 };
  const DAY = 86_400_000, prune = () => {
    for (const m of [st.funded, st.minted]) for (const [k, at] of Object.entries(m)) if (Date.now() - at > DAY) delete m[k];
    const wallets = Object.keys(st.done); for (const k of wallets.slice(0, Math.max(0, wallets.length - 500))) delete st.done[k];
  };
  const save = () => { prune(); writeFileSync(stateFile + ".tmp", toJson(st)); renameSync(stateFile + ".tmp", stateFile); };
  // Daily budgets for everything a stranger can make the server pay for, kept on disk so a restart does not reset them.
  const BUDGET = { fills: 150, gifts: 40, mints: 300 }, RESERVE = parseEther("0.002"); // the reserve pays for closing minutes and refunds
  const today = () => { const n = Math.floor(Date.now() / DAY); if (st.day.n !== n) st.day = { n, fills: 0, gifts: 0, mints: 0, ips: {} }; st.day.ips ??= {}; return st.day; };
  const fail = (message, status) => Object.assign(new Error(message), { status, public: true }); // public: safe to show the visitor
  // One IPv6 /64 counts as one connection. The address is expanded first, so "a::1" and "a:0:0:0::1" land on the same key.
  const ipKey = (ip = "?") => {
    const v4 = ip.match(/(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/); if (v4 && (!ip.includes(":") || /^::ffff:/i.test(ip))) return v4[1];
    if (!ip.includes(":")) return ip;
    const [head, tail = ""] = ip.toLowerCase().split("%")[0].split("::"), a = head ? head.split(":") : [], b = ip.includes("::") && tail ? tail.split(":") : [];
    const full = ip.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
    return full.slice(0, 4).map((h) => (parseInt(h, 16) || 0).toString(16)).join(":") + "::/64";
  };

  const chain = defineChain({ id: CHAIN_ID, name: "Robinhood Chain Testnet", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
  const base = { chain, transport: http(RPC, { retryCount: 2, timeout: 20_000 }), pollingInterval: 400 };
  const pc = createPublicClient(base), server = createWalletClient({ ...base, account: privateKeyToAccount(keys.key) }), bot = createWalletClient({ ...base, account: privateKeyToAccount(keys.buyerKey) });
  const me = server.account.address, state = { ready: false, reason: "Starting." };

  // One line of work for the server's wallet, so two jobs never reuse a nonce.
  let line = Promise.resolve();
  const run = (f) => { const job = line.then(f); line = job.catch(() => {}); return job; };

  // Deploys once, resuming after a restart: each address is saved the moment it exists.
  async function deploy() {
    for (;;) {
      const bal = await pc.getBalance({ address: me }).catch(() => 0n);
      if (bal >= NEED || (st.book && bal > 0n)) break;
      state.reason = `Waiting for test ether: the server wallet ${me} holds ${formatEther(bal)} ETH.`; await sleep(30_000);
    }
    const make = async (path, args) => { const { abi, bytecode } = artifact(path); return (await pc.waitForTransactionReceipt({ hash: await server.deployContract({ abi, bytecode: bytecode.object, args }) })).contractAddress; };
    if (!st.base) { st.base = await make("PlayToken.sol/PlayToken", ["Play NVDA", "NVDA", 18]); save(); log(`testnet: NVDA ${st.base}`); }
    if (!st.usdg) { st.usdg = await make("PlayToken.sol/PlayToken", ["Play USDG", "USDG", 6]); save(); log(`testnet: USDG ${st.usdg}`); }
    if (!st.book) { st.book = await make("MFNBook.sol/MFNBook", [st.base, st.usdg, me]); save(); log(`testnet: book ${st.book}`); }
  }
  let book, buyer, maker, second, inflight = 0; const lastQuote = new Map(); // wallet -> minute of its last quote
  const mint = (token, to, v) => book.send("mint", [to, v], { address: token, abi: tokenAbi });
  const balanceOf = (token, who) => pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [who] });

  /** Keeps the dealer stocked and the second buyer able to pay. Cheap when nothing is low. */
  async function stock() {
    if (!(await book.read("dealers", [me]))) await book.send("setDealer", [me, true]);
    const m = await book.maker(me);
    if (m.base < 300n * E18) { await mint(st.base, me, 1_000n * E18); await book.approve(st.base, maxUint256); await book.send("depositInventory", [1_000n * E18, 0n]); }
    if (m.bond - m.locked < 5_000n * USD) { await mint(st.usdg, me, 20_000n * USD); await book.approve(st.usdg, maxUint256); await book.send("depositBond", [20_000n * USD]); }
    // the second buyer's gas scales with the gift and never eats the reserve; if we cannot top it up, the rest still runs
    if ((await pc.getBalance({ address: bot.account.address })) < GIFT * 2n) {
      const spare = (await pc.getBalance({ address: me })) - RESERVE, top = spare < GIFT * 10n ? spare : GIFT * 10n;
      if (top > GIFT) await pc.waitForTransactionReceipt({ hash: await server.sendTransaction({ to: bot.account.address, value: top }) }); else log("testnet: too little test gas to top up Buyer 2");
    }
    if ((await balanceOf(st.usdg, bot.account.address)) < 5_000n * USD) await mint(st.usdg, bot.account.address, 100_000n * USD);
    await buyer.approve(st.usdg, maxUint256);
  }
  async function tick() { const errors = await maker.tick(); for (const e of errors ?? []) log(`testnet tick: ${e.shortMessage ?? e.message}`); }

  /** Closes each minute 10 minutes after it ends, then pays every buyer's refund to the buyer. */
  async function keep() {
    const now = Math.floor(Date.now() / 1000);
    // each minute and each buyer on its own: one that fails is retried next round and never holds up the others
    for (const p of [...st.pending]) {
      if (now < (p.slot + 1) * SLOT + WINDOW + 5) continue;
      try {
        const s = BigInt(p.slot), sl = await book.slot(me, p.slot, ASK);
        if (sl.size > 0n && !sl.finalized) await book.send("finalize", [me, s, ASK]).catch(async (e) => { if (!(await book.slot(me, p.slot, ASK)).finalized) throw e; });
        let left = 0;
        const record = (t, refund, tx, failed = false) => { (st.done[t] ??= []).unshift({ slot: p.slot, refund, tx, ...(failed && { failed }) }); st.done[t].length = Math.min(st.done[t].length, 20); delete st.done[t].moved; save(); };
        for (const t of p.takers) try {
          if (t === bot.account.address.toLowerCase()) continue; // our own buyer: claiming would spend gas to pay ourselves
          const [size, , claimed] = await book.read("positions", [me, s, ASK, t]); if (size === 0n) continue;
          if (claimed) { if (!st.done[t]?.some((d) => d.slot === p.slot)) record(t, null, null); continue; } // someone else claimed it for them: the money still went to them
          const owed = await book.read("pendingRebate", [me, s, ASK, t]), { receipt } = await book.send("claimRebate", [me, s, ASK, t]);
          record(t, owed.toString(), receipt.transactionHash);
        } catch (e) { left++; log(`testnet refund ${p.slot} ${t.slice(0, 8)}: ${e.shortMessage ?? e.message}`); }
        p.tries = (p.tries ?? 0) + 1;
        if (left && p.tries > 30) for (const t of p.takers) if (t !== bot.account.address.toLowerCase() && !st.done[t]?.some((x) => x.slot === p.slot)) record(t, null, null, true);
        if (!left || p.tries > 30) { st.pending = st.pending.filter((x) => x !== p); save(); } // gives up after about 10 minutes of failures; the log says why
      } catch (e) { p.tries = (p.tries ?? 0) + 1; log(`testnet close ${p.slot}: ${e.shortMessage ?? e.message}`); if (p.tries > 30) { st.pending = st.pending.filter((x) => x !== p); save(); } }
    }
  }

  // Runs in the background: the page can say "waiting for test ether" until the contracts exist.
  (async () => {
    for (let i = 0; ; i++) try { await deploy(); break; } catch (e) { state.reason = "Deploying the contracts. Try again in a minute."; log(`testnet deploy: ${e.shortMessage ?? e.message}`); await sleep(Math.min(60_000, 5_000 * (i + 1))); }
    book = new Book({ address: st.book, publicClient: pc, walletClient: server }); buyer = new Book({ address: st.book, publicClient: pc, walletClient: bot });
    // a quiet chain makes few blocks, so its last block's time can lag far behind; the next block's time still trails the
    // wall clock by a second or two, so planning uses the wall clock minus 3 s (posting refs at :00 was refused as too early)
    book.now = buyer.now = async () => Math.max(Number((await pc.getBlock()).timestamp), Math.floor(Date.now() / 1000) - 3);
    maker = new Maker({ book, master: hexToBytes(keys.master), terms: TERMS, refFor, depthFor: (tier) => (/^\d+$/.test(tier) ? Number(tier) : 10), storePath: join(dataDir, "testnet-deepest.json"), log: (m) => log(`testnet maker: ${m}`) });
    second = new Taker({ book: buyer, api: null, maker: me, storePath: join(dataDir, "testnet-buyer.json") });
    for (let i = 0; ; i++) try { await run(async () => { await stock(); await tick(); }); break; } catch (e) { log(`testnet setup: ${e.shortMessage ?? e.message}`); await sleep(Math.min(60_000, 5_000 * (i + 1))); }
    Object.assign(state, { ready: true, reason: null }); log(`testnet: ready, book ${st.book}`);
    let looping = false; // the next round waits for this one instead of piling up behind it
    const loop = async () => { if (looping) return; looping = true; try { await run(async () => { await keep(); await stock(); await tick(); }); } catch (e) { log(`testnet loop: ${e.shortMessage ?? e.message}`); } finally { looping = false; } };
    setInterval(loop, 20_000).unref();
  })();

  return {
    info: () => ({ ...state, chainId: CHAIN_ID, name: "Robinhood Chain Testnet", rpc: RPC, explorer: EXPLORER, book: st.book, base: st.base, usdg: st.usdg, maker: me, abi: tradeAbi, windowSeconds: WINDOW }),

    /** Test ether for gas and $10,000 of play USDG, each once a day per wallet, within daily budgets.
     * Limits are checked and reserved in one synchronous step after the reads, so requests sent together cannot all pass. */
    async fund(taker, ip) {
      const t = taker.toLowerCase(), key = ipKey(ip);
      const [eth, usdg] = await Promise.all([pc.getBalance({ address: taker }), balanceOf(st.usdg, taker)]);
      const d = today(), needGas = eth < LOW, needUsdg = usdg < 2_000n * USD && !st.minted[t];
      if (!needGas && !needUsdg) return { gas: null, usdg: null };
      if ((d.ips[key] ?? 0) >= 5) throw fail("This connection already set up five wallets today. Use one of those, or come back tomorrow.", 429);
      if (needGas) {
        if (st.funded[t]) throw fail("This wallet already got test gas today and has spent it. Get more from the Robinhood Chain faucet.", 429);
        if (d.gifts >= BUDGET.gifts) throw fail("Today's free test gas is all given out. Get test ETH from the Robinhood Chain faucet and press again.", 503);
      }
      if (needUsdg && d.mints >= BUDGET.mints) throw fail("Today's free test USDG is all given out. Come back tomorrow.", 503);
      // reserve now, before any await; give the reservation back if nothing was sent
      d.ips[key] = (d.ips[key] ?? 0) + 1; if (needGas) { st.funded[t] = Date.now(); d.gifts++; } if (needUsdg) { st.minted[t] = Date.now(); d.mints++; }
      const out = { gas: null, usdg: null };
      try {
        return await run(async () => {
          if ((await pc.getBalance({ address: me })) < RESERVE + (needGas ? GIFT : 0n)) throw fail("Our test gas is low right now. Try again later.", 503);
          if (needGas) out.gas = (await pc.waitForTransactionReceipt({ hash: await server.sendTransaction({ to: taker, value: GIFT }) })).transactionHash;
          if (needUsdg) out.usdg = (await mint(st.usdg, taker, 10_000n * USD)).receipt.transactionHash;
          save(); return out;
        });
      } catch (e) {
        if (needGas && !out.gas) { delete st.funded[t]; d.gifts--; }
        if (needUsdg && !out.usdg) { delete st.minted[t]; d.mints--; }
        if (!out.gas && !out.usdg) d.ips[key]--;
        save(); throw e;
      }
    },

    /** Waits for a fresh minute, has the second buyer buy deeper (once a minute), then quotes the visitor for the same minute.
     * Every cheap check comes first, outside the queue, and at most two quotes wait at once. */
    async quote(taker, shares) {
      const t = taker.toLowerCase(), size = BigInt(shares) * E18, minute = Math.floor(Date.now() / 60_000);
      if (inflight >= 2) throw fail("Two people are buying right now. Press again in a minute.", 503);
      if (lastQuote.get(t) === minute) throw fail("One purchase a minute per wallet. Press again in a minute.", 429);
      inflight++; lastQuote.set(t, minute); if (lastQuote.size > 5_000) lastQuote.clear(); // taken before any await, so requests sent together cannot all pass
      try {
        const allowed = await pc.readContract({ address: st.usdg, abi: erc20Abi, functionName: "allowance", args: [taker, st.book] }).catch(() => 0n);
        if (allowed < 1_000n * USD) { lastQuote.delete(t); throw fail("Allow the contract to take USDG first, then press again.", 400); }
        const sec = Math.floor(Date.now() / 1000) % SLOT;
        if (sec > 20) await sleep((SLOT - sec + 2) * 1000); // gives the visitor most of a minute to sign
        return await run(async () => {
          const raw = async (who, depth) => JSON.parse(toJson(await maker.quote({ side: ASK, size, taker: who, tier: String(depth) })));
          const refused = (e, why) => (e?.code ? fail(e.code === 409 ? "The dealer has sold all it offers this minute. Press again in a minute." : why, e.code === 400 ? 400 : 409) : e);
          // the second buyer buys once a minute, and every visitor in that minute shares it
          const clock = await book.now(), now = Math.floor(clock / SLOT), d = today(); let p = st.pending.find((x) => x.slot === now);
          if ((now + 1) * SLOT - clock < 30) throw fail("Too little of this minute is left to sign in time. Press again in a minute.", 409); // the queue can eat into the minute
          if (!p?.other) {
            if (d.fills >= BUDGET.fills) throw fail("The testnet has had all its purchases for today. Come back tomorrow.", 503);
            if ((await pc.getBalance({ address: me })) < RESERVE) throw fail("Our test gas is low right now. Try again later.", 503);
            const q2 = await second.accept(await raw(bot.account.address, 40).catch((e) => { throw refused(e, "The dealer is not quoting this moment. Press again in a minute."); }), ASK, size), { receipt } = await second.fill(q2); second.store.data = { quotes: {}, fills: {} }; d.fills++;
            if (!p) { p = { slot: Number(q2.slot), takers: [] }; st.pending.push(p); }
            if (!p.takers.includes(bot.account.address.toLowerCase())) p.takers.push(bot.account.address.toLowerCase()); save();
            p.other = { name: "Buyer 2", depth: 40, paid: q2.price.toString(), shares: Number(size / E18), tx: receipt.transactionHash };
          }
          if ((now + 1) * SLOT - (await book.now()) < 25) throw fail("Too little of this minute is left to sign in time. Press again in a minute.", 409);
          const quote = await raw(taker, 10).catch((e) => { throw refused(e, "The dealer is not quoting this moment. Press again in a minute."); }), slot = Number(quote.slot);
          if (p.slot !== slot) throw fail("The minute turned while we set it up. Press again.", 409);
          for (const who of [bot.account.address.toLowerCase(), t]) if (!p.takers.includes(who)) p.takers.push(who);
          save();
          return { quote, slot, ends: (slot + 1) * SLOT, refundAt: (slot + 1) * SLOT + WINDOW + 25, others: [p.other] };
        });
      } finally { inflight--; }
    },

    /** The visitor's purchases still waiting to close, and the refunds already sent. A quote that was never bought is left out. */
    async status(taker) {
      const t = taker.toLowerCase(), now = Date.now() / 1000, waiting = [];
      for (const p of st.pending.filter((x) => x.takers.includes(t))) {
        p.bought ??= [];
        if (!p.bought.includes(t) && book) { const [size] = await book.read("positions", [me, BigInt(p.slot), ASK, taker]).catch(() => [0n]); if (size > 0n) p.bought.push(t); else if (now > (p.slot + 1) * SLOT + 5) continue; }
        waiting.push({ slot: p.slot, refundAt: (p.slot + 1) * SLOT + WINDOW + 25, bought: p.bought.includes(t) });
      }
      return { waiting, paid: st.done[t] ?? [] };
    },
  };
}

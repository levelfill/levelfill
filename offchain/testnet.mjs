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
  st.pending ??= []; st.done ??= {}; st.funded ??= {};
  const save = () => { writeFileSync(stateFile + ".tmp", toJson(st)); renameSync(stateFile + ".tmp", stateFile); };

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
  let book, buyer, maker, second; const gasByIp = new Map(); // ip -> [day, count], memory only
  const mint = (token, to, v) => book.send("mint", [to, v], { address: token, abi: tokenAbi });
  const balanceOf = (token, who) => pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [who] });

  /** Keeps the dealer stocked and the second buyer able to pay. Cheap when nothing is low. */
  async function stock() {
    if (!(await book.read("dealers", [me]))) await book.send("setDealer", [me, true]);
    const m = await book.maker(me);
    if (m.base < 300n * E18) { await mint(st.base, me, 1_000n * E18); await book.approve(st.base, maxUint256); await book.send("depositInventory", [1_000n * E18, 0n]); }
    if (m.bond - m.locked < 5_000n * USD) { await mint(st.usdg, me, 20_000n * USD); await book.approve(st.usdg, maxUint256); await book.send("depositBond", [20_000n * USD]); }
    if ((await pc.getBalance({ address: bot.account.address })) < LOW) await pc.waitForTransactionReceipt({ hash: await server.sendTransaction({ to: bot.account.address, value: parseEther("0.002") }) });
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
        for (const t of p.takers) try {
          const [size, , claimed] = await book.read("positions", [me, s, ASK, t]); if (size === 0n || claimed) continue;
          const owed = await book.read("pendingRebate", [me, s, ASK, t]), { receipt } = await book.send("claimRebate", [me, s, ASK, t]);
          if (t !== bot.account.address.toLowerCase()) { (st.done[t] ??= []).unshift({ slot: p.slot, refund: owed.toString(), tx: receipt.transactionHash }); st.done[t].length = Math.min(st.done[t].length, 20); save(); }
        } catch (e) { left++; log(`testnet refund ${p.slot} ${t.slice(0, 8)}: ${e.shortMessage ?? e.message}`); }
        p.tries = (p.tries ?? 0) + 1;
        if (!left || p.tries > 30) { st.pending = st.pending.filter((x) => x !== p); save(); } // gives up after about 10 minutes of failures; the log says why
      } catch (e) { p.tries = (p.tries ?? 0) + 1; log(`testnet close ${p.slot}: ${e.shortMessage ?? e.message}`); if (p.tries > 30) { st.pending = st.pending.filter((x) => x !== p); save(); } }
    }
  }

  // Runs in the background: the page can say "waiting for test ether" until the contracts exist.
  (async () => {
    for (let i = 0; ; i++) try { await deploy(); break; } catch (e) { state.reason = "Deploying the contracts. Try again in a minute."; log(`testnet deploy: ${e.shortMessage ?? e.message}`); await sleep(Math.min(60_000, 5_000 * (i + 1))); }
    book = new Book({ address: st.book, publicClient: pc, walletClient: server }); buyer = new Book({ address: st.book, publicClient: pc, walletClient: bot });
    // a quiet chain makes no blocks, so its last block's time can lag: the clock used for planning is never behind the wall clock
    book.now = buyer.now = async () => Math.max(Number((await pc.getBlock()).timestamp), Math.floor(Date.now() / 1000));
    maker = new Maker({ book, master: hexToBytes(keys.master), terms: TERMS, refFor, depthFor: (tier) => (/^\d+$/.test(tier) ? Number(tier) : 10), storePath: join(dataDir, "testnet-deepest.json"), log: (m) => log(`testnet maker: ${m}`) });
    second = new Taker({ book: buyer, api: null, maker: me, storePath: join(dataDir, "testnet-buyer.json") });
    for (let i = 0; ; i++) try { await run(async () => { await stock(); await tick(); }); break; } catch (e) { log(`testnet setup: ${e.shortMessage ?? e.message}`); await sleep(Math.min(60_000, 5_000 * (i + 1))); }
    Object.assign(state, { ready: true, reason: null }); log(`testnet: ready, book ${st.book}`);
    const loop = async () => { try { await run(async () => { await tick(); await keep(); }); } catch (e) { log(`testnet loop: ${e.shortMessage ?? e.message}`); } };
    setInterval(loop, 20_000).unref();
  })();

  return {
    info: () => ({ ...state, chainId: CHAIN_ID, name: "Robinhood Chain Testnet", rpc: RPC, explorer: EXPLORER, book: st.book, base: st.base, usdg: st.usdg, maker: me, abi: tradeAbi, windowSeconds: WINDOW }),

    /** Test ether for gas (once a day per wallet) and $10,000 of play USDG. */
    fund: (taker, ip) => run(async () => {
      const t = taker.toLowerCase(), out = { gas: null }, day = Math.floor(Date.now() / 86_400_000), [d, n] = gasByIp.get(ip) ?? [day, 0];
      if ((await pc.getBalance({ address: taker })) < LOW) {
        if (d === day && n >= 3) throw Object.assign(new Error("This connection already got test gas for three wallets today. Get more from the Robinhood Chain faucet."), { status: 429 });
        if (Date.now() - (st.funded[t] ?? 0) < 86_400_000) throw Object.assign(new Error("This wallet already got test gas today and has spent it. Get more from the Robinhood Chain faucet."), { status: 429 });
        if ((await pc.getBalance({ address: me })) < parseEther("0.0008")) throw Object.assign(new Error("Our test gas has run out for now. Get test ETH from the Robinhood Chain faucet and press again."), { status: 503 });
        out.gas = (await pc.waitForTransactionReceipt({ hash: await server.sendTransaction({ to: taker, value: GIFT }) })).transactionHash; st.funded[t] = Date.now(); save(); gasByIp.set(ip, [day, d === day ? n + 1 : 1]);
      }
      if ((await balanceOf(st.usdg, taker)) < 2_000n * USD) out.usdg = (await mint(st.usdg, taker, 10_000n * USD)).receipt.transactionHash;
      return out;
    }),

    /** Waits for a fresh minute, has the second buyer buy deeper, then quotes the visitor for the same minute. */
    async quote(taker, shares) {
      const size = BigInt(shares) * E18, sec = Math.floor(Date.now() / 1000) % SLOT;
      if (sec > 20) await sleep((SLOT - sec + 2) * 1000); // gives the visitor most of a minute to sign
      return run(async () => {
        await stock(); await tick();
        const t = taker.toLowerCase(), raw = async (who, depth) => JSON.parse(toJson(await maker.quote({ side: ASK, size, taker: who, tier: String(depth) })));
        // only a wallet that already allowed USDG on chain gets a quote: a quote makes the second buyer spend our gas
        const allowed = await pc.readContract({ address: st.usdg, abi: erc20Abi, functionName: "allowance", args: [taker, st.book] });
        if (allowed < 1_000n * USD) throw Object.assign(new Error("Allow the contract to take USDG first, then press again."), { status: 400 });
        // the second buyer buys once a minute, and every visitor in that minute shares it
        const now = Math.floor((await book.now()) / SLOT); let p = st.pending.find((x) => x.slot === now);
        if (!p?.other) {
          const q2 = await second.accept(await raw(bot.account.address, 40).catch((e) => { throw e?.code ? Object.assign(new Error("The dealer is not quoting this moment. Press again in a minute."), { status: 409 }) : e; }), ASK, size), { receipt } = await second.fill(q2); second.store.data = { quotes: {}, fills: {} };
          if (!p) { p = { slot: Number(q2.slot), takers: [] }; st.pending.push(p); }
          p.other = { name: "Buyer 2", depth: 40, paid: q2.price.toString(), shares: Number(size / E18), tx: receipt.transactionHash };
        }
        const quote = await raw(taker, 10).catch((e) => { throw e?.code ? Object.assign(new Error(e.code === 409 ? "The dealer has sold all it offers this minute. Press again in a minute." : "The dealer is not quoting this moment. Press again in a minute."), { status: e.code === 400 ? 400 : 409 }) : e; }), slot = Number(quote.slot);
        if (p.slot !== slot) throw new Error("The minute turned while we set it up. Press again.");
        for (const who of [bot.account.address.toLowerCase(), t]) if (!p.takers.includes(who)) p.takers.push(who);
        save();
        return { quote, slot, ends: (slot + 1) * SLOT, refundAt: (slot + 1) * SLOT + WINDOW + 25, others: [p.other] };
      });
    },

    /** The visitor's purchases still waiting to close, and the refunds already paid to them. */
    status(taker) {
      const t = taker.toLowerCase();
      return { waiting: st.pending.filter((p) => p.takers.includes(t)).map((p) => ({ slot: p.slot, refundAt: (p.slot + 1) * SLOT + WINDOW + 25 })), paid: st.done[t] ?? [] };
    },
  };
}

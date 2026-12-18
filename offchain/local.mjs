// A throwaway local chain with mock tokens, for tests and the demo.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { createPublicClient, createTestClient, createWalletClient, defineChain, http, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { artifact, Book, SLOT } from "./book.mjs";
import { Maker } from "./maker.mjs";
import { createApi } from "./api.mjs";
import { Taker } from "./taker.mjs";
import { Keeper } from "./keeper.mjs";

const E18 = 10n ** 18n, require = createRequire(import.meta.url);
const freePort = () => new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
export const REF = 231_470_000n, START_USDG = 10n ** 12n;
export const TERMS = { spreadAskBps: 40, spreadBidBps: 45, tickBps: 1, capAsk: (43n * E18).toString(), capBid: (43n * E18).toString() }; // about $10k a minute
export const KEYS = { "demo-vip-key": "vip" };

/** chainId: give the page's chain its own id, so a wallet that already knows another local chain (31337) does not mix them up. */
export async function startLocal({ log, makerOptions, chainId = foundry.id, symbols = ["AAPL", "USDG"] } = {}) {
  const port = await freePort(), os = process.platform, arch = process.arch === "x64" ? "amd64" : process.arch;
  // ANVIL_BIN: a host whose glibc is too old for the npm binary runs a wrapped copy instead (see deploy/)
  const bin = process.env.ANVIL_BIN || require.resolve(`@foundry-rs/anvil-${os}-${arch}/package.json`).replace("package.json", os === "win32" ? "bin/anvil.exe" : "bin/anvil");
  const anvil = spawn(bin, ["--port", String(port), "--chain-id", String(chainId), "--silent", "--prune-history", "--transaction-block-keeper", "200"], { stdio: "ignore" }), kill = () => anvil.kill();
  process.once("exit", kill);
  const chain = chainId === foundry.id ? foundry : defineChain({ ...foundry, id: chainId, name: "Levelfill test chain" });
  const base = { chain, transport: http(`http://127.0.0.1:${port}`, { retryCount: 0 }), pollingInterval: 20, cacheTime: 0 };
  const publicClient = createPublicClient(base), test = createTestClient({ ...base, mode: "anvil" });
  for (let i = 0; ; i++) try { await publicClient.getChainId(); break; } catch (e) { if (i > 100) { kill(); throw e; } await new Promise((r) => setTimeout(r, 50)); }
  await test.setBlockTimestampInterval({ interval: 1 }); // each block is one second after the last, so a quiet hour changes nothing

  const wallet = async () => { const account = privateKeyToAccount(generatePrivateKey()); await test.setBalance({ address: account.address, value: parseEther("100") }); return createWalletClient({ ...base, account }); };
  const admin = await wallet();
  const deploy = async (path, args) => { const { abi, bytecode } = artifact(path); return (await publicClient.waitForTransactionReceipt({ hash: await admin.deployContract({ abi, bytecode: bytecode.object, args }) })).contractAddress; };
  // PlayToken, not the tests' MockToken: MockToken has an open pause(), and the page's /rpc lets anyone send transactions
  const tokenAbi = artifact("PlayToken.sol/PlayToken").abi, aapl = await deploy("PlayToken.sol/PlayToken", [`Play ${symbols[0]}`, symbols[0], 18]), usdg = await deploy("PlayToken.sol/PlayToken", [`Play ${symbols[1]}`, symbols[1], 6]);
  const address = await deploy("MFNBook.sol/MFNBook", [aapl, usdg, admin.account.address]), asAdmin = new Book({ address, publicClient, walletClient: admin });
  const person = async (shares = 1_000n * E18) => {
    const b = new Book({ address, publicClient, walletClient: await wallet() });
    await asAdmin.send("mint", [b.me, shares], { address: aapl, abi: tokenAbi }); await asAdmin.send("mint", [b.me, START_USDG], { address: usdg, abi: tokenAbi });
    return b;
  };

  const mm = await person(); await asAdmin.send("setDealer", [mm.me, true]); await mm.approve(aapl, 1_000n * E18); await mm.approve(usdg, START_USDG);
  await mm.send("depositBond", [1_700_000_000n]); await mm.send("depositInventory", [1_000n * E18, START_USDG / 2n]); // the plan's $1.7k bond
  const maker = new Maker({ book: mm, master: new Uint8Array(randomBytes(32)), terms: TERMS, refFor: async (s) => REF + BigInt(s % 7) * 10_000n, depthFor: (tier) => (tier === "vip" ? 40 : 10), log, ...makerOptions });
  // a slow chain can let the next minute start before its reference price lands (TooLate): one more round reads the clock again
  const [error] = (await maker.tick()).length ? await maker.tick() : []; if (error) { kill(); throw error; }
  const api = createApi({ maker, keys: KEYS, log }); await new Promise((ok) => api.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${api.address().port}`;
  const warp = async (timestamp) => { await test.setNextBlockTimestamp({ timestamp: BigInt(timestamp) }); await test.mine({ blocks: 1 }); };
  return {
    rpc: `http://127.0.0.1:${port}`, chainId, publicClient, address,
    /** Gas for a visitor's own wallet. Test ether, worth nothing. */
    async gas(to) { if ((await publicClient.getBalance({ address: to })) < parseEther("0.1")) await test.setBalance({ address: to, value: parseEther("1") }); }, aapl, usdg, maker, url, warp, asAdmin, bookFrom: () => person(), mint: (token, to, v) => asAdmin.send("mint", [to, v], { address: token, abi: tokenAbi }), keeper: new Keeper({ book: asAdmin, log }),
    taker: async (options) => new Taker({ book: await person(), api: url, maker: mm.me, log, ...options }),
    usdgOf: (who) => publicClient.readContract({ address: usdg, abi: tokenAbi, functionName: "balanceOf", args: [who] }),
    /** Moves to 2 seconds into the next minute. */
    async nextSlot() { const s = Math.floor((await mm.now()) / SLOT) + 1; await warp(s * SLOT + 2); return s; },
    async stop() { api.closeAllConnections(); await new Promise((ok) => api.close(ok)); process.off("exit", kill); await new Promise((ok) => { anvil.once("exit", ok); kill(); }); },
  };
}

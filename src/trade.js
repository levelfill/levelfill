// Buying with the visitor's own wallet. Loaded only when they press the button: `npm run trade` builds public/trade.js.
// Nothing from the server is trusted: the quote's proof, price and signature are checked here against the chain,
// through the visitor's own wallet, before the wallet is asked to sign anything.
import { decodeFunctionResult, encodeFunctionData, erc20Abi, maxUint256, numberToHex, verifyTypedData } from "viem";
import { ASK, amountOf, typedQuote, verifyQuote } from "/chain.mjs";

export class WalletTrade {
  constructor(provider, chain) { Object.assign(this, { provider, chain }); }
  req(method, params = []) { return this.provider.request({ method, params }); }

  async connect() { const [a] = await this.req("eth_requestAccounts"); if (!a) throw Object.assign(new Error("Your wallet shared no address."), { code: 4001 }); this.me = a; return a; }

  /** Moves the wallet to the test chain, and adds it first if the wallet has never seen it. */
  async useChain() {
    const id = numberToHex(this.chain.chainId);
    const on = async () => Number(await this.req("eth_chainId")) === this.chain.chainId; // some wallets answer "0xB626" or a number
    if (await on()) return;
    try { await this.req("wallet_switchEthereumChain", [{ chainId: id }]); }
    catch (e) {
      if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902 && !/unrecognized|not added|unknown chain/i.test(e?.message ?? "")) throw e;
      await this.req("wallet_addEthereumChain", [{ chainId: id, chainName: this.chain.name, rpcUrls: [new URL(this.chain.rpc, location.href).href], ...(this.chain.explorer && { blockExplorerUrls: [this.chain.explorer] }), nativeCurrency: { name: "Test ether", symbol: "ETH", decimals: 18 } }]);
    }
    if (!(await on())) throw new Error("Your wallet is still on another network. Switch it to the Levelfill test chain and try again.");
  }

  async read(address, abi, functionName, args) {
    const data = await this.req("eth_call", [{ to: address, data: encodeFunctionData({ abi, functionName, args }) }, "latest"]);
    return decodeFunctionResult({ abi, functionName, data });
  }
  usdg() { return this.read(this.chain.usdg, erc20Abi, "balanceOf", [this.me]); }

  /** The same checks as the taker SDK (offchain/taker.mjs), in the browser. */
  async check(q, size) {
    const c = this.chain, bad = (why) => { throw new Error(`We refused the quote: ${why}.`); };
    if (q.maker.toLowerCase() !== c.maker.toLowerCase()) bad("it came from another dealer");
    if (q.taker.toLowerCase() !== this.me.toLowerCase() || q.size !== size.toString() || q.side !== ASK) bad("it is not what you asked for");
    const [root, ref] = await Promise.all([this.read(c.book, c.abi, "roots", [c.maker, BigInt(q.leaf.day)]), this.read(c.book, c.abi, "refs", [c.maker, BigInt(q.slot)])]);
    if (!verifyQuote({ root, leaf: q.leaf, proof: q.proof, side: ASK, depth: q.depth, preimage: q.preimage })) bad("its proof does not match what the dealer locked in for the day");
    const price = amountOf(ASK, q.leaf, ref, q.depth, size);
    if (price.toString() !== q.price) bad("its price is not the locked-in one");
    if (!(await verifyTypedData({ address: c.maker, signature: q.signature, ...typedQuote({ chainId: c.chainId, book: c.book, ...q, size }) }))) bad("the dealer did not sign it");
    return { ...q, size, price, ref };
  }

  async send(to, data, label) {
    const hash = await this.req("eth_sendTransaction", [{ from: this.me, to, data }]);
    for (let i = 0; i < 240; i++) {
      const r = await this.req("eth_getTransactionReceipt", [hash]);
      if (r) { if (r.status !== "0x1") throw new Error(`${label} failed on the chain.`); return hash; }
      await new Promise((ok) => setTimeout(ok, 500));
    }
    throw new Error(`${label} was sent but has not landed yet.`);
  }

  /** Two signatures: allow the book to take the payment (skipped if already allowed), then buy. */
  async buy(q, onStep) {
    const c = this.chain, allowed = await this.read(c.usdg, erc20Abi, "allowance", [this.me, c.book]);
    if (allowed < q.price) { onStep("approve"); await this.send(c.usdg, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [c.book, maxUint256] }), "Allowing USDG"); }
    onStep("fill");
    const args = { maker: q.maker, side: q.side, depth: q.depth, preimage: q.preimage, taker: q.taker, size: q.size, nonce: BigInt(q.nonce), leaf: { ...q.leaf, capAsk: BigInt(q.leaf.capAsk), capBid: BigInt(q.leaf.capBid) }, proof: q.proof, signature: q.signature };
    return this.send(c.book, encodeFunctionData({ abi: c.abi, functionName: "fill", args: [args, q.price] }), "The purchase");
  }
  /** Lets the book take USDG, once, before any quote: on a real clock the quote's minute should go to the purchase. */
  async allow(amount) {
    const c = this.chain; if ((await this.read(c.usdg, erc20Abi, "allowance", [this.me, c.book])) >= amount) return false;
    await this.send(c.usdg, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [c.book, maxUint256] }), "Allowing USDG");
    if ((await this.read(c.usdg, erc20Abi, "allowance", [this.me, c.book])) < amount) throw new Error("Your wallet allowed less USDG than a purchase needs. Press again and keep the amount the wallet suggests.");
    return true;
  }
  owed(slot) { return this.read(this.chain.book, this.chain.abi, "pendingRebate", [this.chain.maker, BigInt(slot), ASK, this.me]); }
  claim(slot) { return this.send(this.chain.book, encodeFunctionData({ abi: this.chain.abi, functionName: "claimRebate", args: [this.chain.maker, BigInt(slot), ASK, this.me] }), "Collecting the refund"); }
  watch(address, symbol, decimals) { return this.req("wallet_watchAsset", { type: "ERC20", options: { address, symbol, decimals } }).catch(() => false); }
}

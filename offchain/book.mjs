// Shared chain access: one ordered transaction queue per wallet, chain time, and named slot fields.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { erc20Abi } from "viem";

export const SLOT = 60, WINDOW = 600, GRACE = 60;
export const artifact = (path) => JSON.parse(readFileSync(new URL(`../out/${path}.json`, import.meta.url), "utf8"));
export const bookAbi = artifact("MFNBook.sol/MFNBook").abi;

export class Book {
  #queue = Promise.resolve();
  constructor({ address, publicClient, walletClient }) { Object.assign(this, { address, publicClient, walletClient }); }
  get me() { return this.walletClient.account.address; }
  read(functionName, args = []) { return this.publicClient.readContract({ address: this.address, abi: bookAbi, functionName, args }); }
  get chainId() { return this.publicClient.chain.id; }
  async now() { return Number((await this.publicClient.getBlock()).timestamp); }

  /** Simulates first, so a refusal comes back as the contract's own error name and costs nothing. */
  send(functionName, args, { address = this.address, abi = bookAbi } = {}) {
    const job = this.#queue.then(async () => {
      const { request, result } = await this.publicClient.simulateContract({ account: this.walletClient.account, address, abi, functionName, args });
      const receipt = await this.publicClient.waitForTransactionReceipt({ hash: await this.walletClient.writeContract(request) });
      if (receipt.status !== "success") throw new Error(`${functionName} reverted in ${receipt.transactionHash}`);
      return { result, receipt };
    });
    this.#queue = job.catch(() => {});
    return job;
  }
  async slot(maker, s, side) {
    const [tip, size, depthSize, best, tickBps, finalized, exposure, fines] = await this.read("slots", [maker, BigInt(s), side]);
    return { tip, size, depthSize, best, tickBps, finalized, exposure, fines };
  }
  async maker(address) { const [bond, locked, base, quote] = await this.read("makers", [address]); return { bond, locked, base, quote }; }
  async approve(token, amount) {
    const allowed = await this.publicClient.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [this.me, this.address] });
    if (allowed < amount) await this.send("approve", [this.address, amount], { address: token, abi: erc20Abi });
  }
}
/** The tuple that fill() takes, from a checked quote. */
export const fillArgs = (q) => ({ maker: q.maker, side: q.side, depth: q.depth, preimage: q.preimage, taker: q.taker, size: BigInt(q.size), nonce: BigInt(q.nonce), leaf: q.leaf, proof: q.proof, signature: q.signature });
export const errorName = (e) => e?.walk?.((x) => x.data?.errorName)?.data?.errorName ?? null;

/** A small JSON file that is complete on disk before save() returns. */
export class Store {
  constructor(path) {
    this.path = path; this.data = {};
    if (path) try { this.data = JSON.parse(readFileSync(path, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  save() { if (!this.path) return; writeFileSync(this.path + ".tmp", JSON.stringify(this.data), { flush: true }); renameSync(this.path + ".tmp", this.path); }
}

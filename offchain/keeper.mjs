// Closes finished slots. Anyone can run it, and it has no special rights.
import { bookAbi, SLOT, WINDOW, errorName } from "./book.mjs";

export class Keeper {
  constructor({ book, fromBlock = 0n, range = 9_000n, log = () => {} }) { Object.assign(this, { book, next: fromBlock, range, log }); this.open = new Map(); }
  async tick() {
    const head = await this.book.publicClient.getBlock(), now = Number(head.timestamp); let closed = 0;
    while (this.next <= head.number) { // moves on only after a range was read in full
      const last = this.next + this.range - 1n, toBlock = last < head.number ? last : head.number;
      const logs = await this.book.publicClient.getContractEvents({ address: this.book.address, abi: bookAbi, eventName: "Filled", fromBlock: this.next, toBlock });
      for (const { args } of logs) this.open.set(`${args.maker}:${args.slot}:${args.side}`, args);
      this.next = toBlock + 1n;
    }
    for (const [key, { maker, slot, side }] of this.open) {
      if (now < (Number(slot) + 1) * SLOT + WINDOW) continue;
      try { await this.book.send("finalize", [maker, slot, side]); closed++; this.log(`finalized ${key}`); } catch (e) { if (errorName(e) !== "AlreadySet") throw e; }
      this.open.delete(key);
    }
    return closed;
  }
}

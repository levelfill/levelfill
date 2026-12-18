// npm run demo: ceritanya dari awal sampai akhir di chain lokal sekali pakai, dengan token tiruan.
import { startLocal, START_USDG } from "./local.mjs";
import { ASK } from "./chain.mjs";

const usd = (v) => "$" + (Number(v) / 1e6).toFixed(4), SIZE = 2n * 10n ** 18n, gas = {};
const net = await startLocal();
const spent = async (t) => START_USDG - (await net.usdgOf(t.book.me));
const buy = async (t, label) => { const q = await t.quote(ASK, SIZE), { receipt } = await t.fill(q); (gas[label] ??= []).push(Number(receipt.gasUsed)); return q; };

async function scene(title, { vipFills, honest }) {
  console.log(`\n=== ${title} ===`);
  const retail = []; for (let i = 0; i < 5; i++) retail.push(await net.taker());
  const vip = await net.taker({ apiKey: "demo-vip-key" }); net.maker.disclose = honest;
  await net.maker.tick(); const s = await net.nextSlot(), end = (s + 1) * 60;
  for (const t of retail) await buy(t, "fill"); const before = await spent(retail[0]);
  console.log(`5 retail beli 2 AAPL di depth 10, masing-masing bayar ${usd(before)}`);
  const q = vipFills ? await buy(vip, "fill") : await vip.quote(ASK, SIZE);
  console.log(`VIP ${vipFills ? "beli" : "cuma menerima quote"} di depth ${q.depth}: ${usd(q.price)}`);
  await net.warp(end + 5); await net.maker.tick();
  await net.warp(end + 65); const { bounty } = await vip.tick();
  console.log(`depth terbaik di chain: ${(await vip.book.slot(vip.maker, s, ASK)).best}${vipFills ? " (otomatis dari fill VIP)" : honest ? " (MM mengaku sendiri)" : " (dilaporkan SDK si VIP)"}`);
  await net.warp(end + 600); await net.keeper.tick();
  for (const t of retail) await t.tick();
  const after = await spent(retail[0]);
  console.log(`rebate per retail ${usd(before - after)}, jadi harga akhirnya ${usd(after)}`);
  if (!vipFills) console.log(`bounty si VIP: ${usd(bounty)}`);
  const gap = after > q.price ? after - q.price : q.price - after;
  if (gap > 2n) throw new Error("retail tidak mendapat harga terbaik");
}
try {
  await scene("1. VIP beli lebih murah", { vipFills: true, honest: true });
  await scene("2. VIP tidak jadi beli, MM jujur", { vipFills: false, honest: true });
  await scene("3. VIP tidak jadi beli, MM diam-diam", { vipFills: false, honest: false });
  console.log(`\ngas per fill: ${Math.min(...gas.fill).toLocaleString("id")} sampai ${Math.max(...gas.fill).toLocaleString("id")}`);
} finally { await net.stop(); }

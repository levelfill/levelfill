// The live market page: the last day of Arcus trades per token, and a check of a price someone was offered.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const usd = (v) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: v >= 1 ? 2 : 4, maximumFractionDigits: v >= 1 ? 2 : 4 });
const big = (v) => v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${Math.round(v)}`;
const pct = (bps) => `${(bps / 100).toFixed(2)}%`;
const ago = (s) => { const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60)); return m < 1 ? "just now" : m < 90 ? `${m} min ago` : `${Math.round(m / 60)} hours ago`; };
const tx = (h, t) => el("a", { href: `https://robinhoodchain.blockscout.com/tx/${h}`, textContent: t, target: "_blank", rel: "noopener" });
let rows = [], filter = "";

function render() {
  const shown = rows.filter((r) => !filter || r.symbol.toLowerCase().includes(filter));
  $("m-rows").replaceChildren(...(shown.length ? shown.map((r) => {
    const last = (side) => (r[side] ? el("span", {}, tx(r[side].tx, usd(r[side].price)), el("small", { textContent: ago(r[side].ts) })) : "—");
    const gap = r.shared ? `${pct(r.medianBps)} / ${pct(r.worstBps)}` : "—";
    const pick = el("button", { type: "button", className: "link", textContent: "Check a price" }); pick.setAttribute("aria-label", `Check a price for ${r.symbol}`);
    pick.addEventListener("click", () => { $("pc-token").value = r.token; $("pc-price").focus(); $("h-check").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
    const cell = (label, kid) => { const td = el("td", {}, kid); td.dataset.l = label; return td; };
    return el("tr", {}, el("th", { scope: "row", textContent: r.symbol }), cell("Trades", `${r.trades} by ${r.takers} wallet${r.takers > 1 ? "s" : ""}`), cell("Volume", big(r.volume)), cell("Last buy", last("lastBuy")), cell("Last sell", last("lastSell")), cell("Same-minute gap", gap), cell("", pick));
  }) : [el("tr", {}, el("td", { colSpan: 7, textContent: `No token matches “${filter}”.` }))]));
}

async function load() {
  try {
    const r = await fetch("/api/market"); if (!r.ok) throw new Error();
    const m = await r.json(), picked = $("pc-token").value; rows = m.rows;
    $("m-when").textContent = `${m.tokens} tokens traded; last read ${ago(m.to)}.`;
    $("pc-token").replaceChildren(el("option", { value: "", textContent: "Pick a token" }), ...rows.map((t) => el("option", { value: t.token, textContent: t.symbol })));
    if (picked) $("pc-token").value = picked;
    render();
  } catch { $("m-when").textContent = "The trades did not load. Reload the page to try again."; }
}

$("m-find").addEventListener("input", (e) => { filter = e.target.value.trim().toLowerCase(); render(); });

$("pcheck").addEventListener("submit", async (e) => {
  e.preventDefault();
  const token = $("pc-token").value, side = new FormData(e.target).get("side"), raw = $("pc-price").value.replace(/[$,\s]/g, ""), price = Number(raw), sym = rows.find((r) => r.token === token)?.symbol ?? "this token";
  const say = (a, b) => { $("pc-big").textContent = a; $("pc-why").replaceChildren(...[b].flat()); $("pc-out").classList.remove("idle"); };
  $("pc-token").removeAttribute("aria-invalid"); $("pc-price").removeAttribute("aria-invalid");
  if (!token) { $("pc-token").setAttribute("aria-invalid", "true"); $("pc-token").focus(); return say("Pick a token first.", "It is the stock token you were quoted for."); }
  if (!(price > 0)) { $("pc-price").setAttribute("aria-invalid", "true"); $("pc-price").focus(); return say("Type the price you were offered.", "In US dollars per token, for example 136.20."); }
  $("pc-go").setAttribute("aria-busy", "true");
  try {
    const r = await fetch("/api/price", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, side, price }) }), c = await r.json();
    if (!r.ok) throw new Error(c.error);
    const who = side === "buy" ? "bought" : "sold", span = c.minutes < 90 ? `${c.minutes} minute${c.minutes > 1 ? "s" : ""}` : `${Math.round(c.minutes / 60)} hours`;
    if (!c.trades) return say(`Nobody ${who} ${sym} on Arcus in the last day.`, "With nothing to compare, there is no fair price to show. Ask more than one dealer.");
    const off = c.vsMedianBps, verdict = Math.abs(off) <= 2 ? `${usd(price)} is in line with what others just ${who} at.` : off > 0 ? `${usd(price)} is ${pct(off)} ${side === "buy" ? "more than" : "less than"} the middle of the latest trades.` : `${usd(price)} is ${pct(-off)} better than the middle of the latest trades.`;
    say(verdict, [`The last ${c.trades} ${side === "buy" ? "purchase" : "sale"}${c.trades > 1 ? "s" : ""} of ${sym}, over ${span}, went through between ${usd(c.low)} and ${usd(c.high)}; the middle one was ${usd(c.median)}. `, el("b", { textContent: `${c.better} of ${c.trades}` }), ` got a better price than yours. Last trade: `, tx(c.last.tx, `${usd(c.last.price)}, ${ago(c.last.ts)}`), ". Prices move, so a quote from several minutes ago may be stale."]);
  } catch (err) { say("We could not check that price.", err.message || "Try again in a moment."); }
  finally { $("pc-go").removeAttribute("aria-busy"); }
});

$("pc-out").classList.add("idle");
load(); setInterval(() => { if (!document.hidden) load(); }, 30_000);

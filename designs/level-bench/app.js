import { ASK, K, amountOf, hashN, hex, preimage, tipOf, verifyQuote } from "/chain.mjs";
import { Bench, still } from "/bench.js?v=8";

const $ = (id) => document.getElementById(id), N = 5, E18 = 10n ** 18n, NAMES = ["You", "Buyer 2", "Buyer 3", "Buyer 4", "Buyer 5"], COUNT = ["No", "One", "Two", "Three", "Four", "Five"];
const usd = (v, d = 2) => "$" + (Number(v) / 1e6).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }), wait = (ms) => new Promise((ok) => setTimeout(ok, still.matches ? 0 : ms));
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const CHECK = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 10.5 8 15.5 17 5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CROSS = CHECK.replace("M3 10.5 8 15.5 17 5", "M5 5 15 15M15 5 5 15");
async function call(path, body) {
  let r; try { r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); } catch { throw new Error("No connection to the test chain. Check that the page is still online, then try again."); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? "The test chain did not answer. Try again."); return j;
}
const track = (name) => void call("/api/event", { name }).catch(() => {});
const memory = { get(k, d) { try { return JSON.parse(localStorage.getItem("evenfill:" + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("evenfill:" + k, JSON.stringify(v)); } catch { /* private mode */ } } };

/* ---- bench ---- */
const tubes = NAMES.map((name, i) => {
  const who = el("span", { className: "who", textContent: name }), price = el("span", { className: "price", textContent: "…" }), back = el("span", { className: "back" });
  const input = el("input", { type: "range", min: 0, max: K, step: 1, value: K - [10, 6, 14, 9, 40][i] }); input.setAttribute("aria-label", `${name}: price asked per share`); input.setAttribute("aria-orientation", "vertical");
  const box = el("div", { className: "tube" }, who, price, input, back); document.querySelector(".tubes").append(box); return { box, who, price, input, back, depth: () => K - input.value };
});
const bench = new Bench($("glass"), tubes.map((t) => t.box)), state = { busy: false, settled: false, last: null, ref: null, leaf: null, run: 0 };
const depths = () => tubes.map((t) => t.depth()), priceOf = (d, shares = 1) => amountOf(ASK, state.leaf, state.ref, d, BigInt(shares) * E18);
const setStatus = (text) => { $("status").textContent = text; };

function showAsked() {
  const d = depths(), min = Math.max(...d), leaver = $("unused").checked ? d.indexOf(min) : -1; state.settled = false; bench.line = min; bench.handles = true;
  tubes.forEach((t, i) => { const p = usd(priceOf(d[i])); t.price.textContent = p; t.back.replaceChildren(...(i === d.indexOf(min) && new Set(d).size > 1 ? ["best price"] : [])); t.who.textContent = NAMES[i]; t.input.setAttribute("aria-valuetext", p); bench.set(i, { toDepth: d[i], toFill: i === leaver ? 0 : 1, toCup: 0, draining: false, ghost: i === leaver }); });
}
function tween(from, to, ms, paint) { const id = state.run, t0 = performance.now(); if (still.matches) return paint(to); const f = (n) => { if (id !== state.run) return; const k = Math.min(1, (n - t0) / ms); paint(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }
const back = (i, v, word) => tubes[i].back.replaceChildren(usd(v), el("span", { textContent: ` ${word}` }));
/** Purchases first, then the refund: the order is the explanation. */
async function play(r) {
  const id = ++state.run, share = (v) => Number(v) / r.shares; bench.line = null; bench.handles = false;
  r.buyers.forEach((b, i) => { const t = tubes[i]; t.back.textContent = ""; t.who.textContent = NAMES[i]; t.price.textContent = usd(share(b.paid ?? b.offered)); bench.set(i, { toDepth: b.depth, toFill: 0, toCup: 0, draining: false, ghost: false }); });
  for (const [i, b] of r.buyers.entries()) { await wait(95); if (id !== state.run) return false; bench.set(i, b.bought ? { toFill: 1 } : { ghost: true }); }
  await wait(620); if (id !== state.run) return false; bench.line = r.best;
  r.buyers.forEach((b, i) => {
    if (!b.bought) { tubes[i].price.replaceChildren(usd(share(b.offered)), el("small", { textContent: "walked away" })); if (Number(r.bounty)) { back(i, r.bounty, "bonus"); bench.set(i, { toCup: 0.4 }); } return; }
    bench.set(i, { toDepth: r.best, toCup: Math.min(1, ((r.best - b.depth) / K) * 1.5), draining: true });
    tween(share(b.paid), share(b.final), 1100, (v) => { tubes[i].price.textContent = usd(v); }); tubes[i].input.setAttribute("aria-valuetext", `asked ${usd(share(b.paid))}, ended at ${usd(share(b.final))}`);
    if (Number(b.refund) >= 5000) back(i, b.refund, "back");
  });
  state.settled = true; return true;
}

const explain = (r) => {
  const i = r.buyers.findIndex((b) => b.depth === Math.max(...r.buyers.map((x) => x.depth))), per = usd(Number(r.fair) / r.shares);
  if (r.buyers.every((b) => !b.bought || Number(b.refund) < 2) && !Number(r.bounty)) return "Everyone was asked the same lowest price, so there was nothing to give back.";
  if (!r.unused) return `${NAMES[i]} paid ${per} a share. That purchase showed the price to the contract, and the contract returned the difference to everyone else.`;
  if (!Number(r.bounty)) return `${NAMES[i]} walked away from ${per} a share, but another buyer had paid the same low price already.`;
  return `${NAMES[i]} ${i ? "was" : "were"} offered ${per} a share and walked away. The dealer said nothing, so ${i ? "that buyer's" : "your"} software showed the quote to the contract and earned ${usd(r.bounty)} from the dealer's deposit.`;
};
/** The short version under the tubes. The full reason is on the receipt. */
const brief = (r) => {
  const i = r.buyers.findIndex((b) => b.depth === Math.max(...r.buyers.map((x) => x.depth))), per = usd(Number(r.fair) / r.shares);
  if (/nothing to give back/.test(explain(r))) return "Everyone was asked the same price, so there was nothing to give back.";
  return r.unused ? `${NAMES[i]} walked away from ${per}, and the others still got that price.` : `${NAMES[i]} paid ${per}, so everyone did.`;
};
const ago = (s) => { const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60)); return m < 1 ? "just now" : m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
const tx = (h) => el("code", { textContent: h.slice(0, 10), title: h });

function receipt(r) {
  const bought = r.buyers.filter((b) => b.bought).length; $("h-receipt").textContent = `${COUNT[bought]} buyers, one price: ${usd(Number(r.fair) / r.shares)} a share`; $("receipt-why").textContent = explain(r);
  $("rows").replaceChildren(...r.buyers.map((b, i) => {
    const cell = (text, className = "", label) => { const td = el("td", { textContent: text, className }); if (label) td.dataset.l = label; return td; }; const head = el("th", { scope: "row", textContent: NAMES[i] });
    return b.bought ? el("tr", {}, head, cell(usd(b.paid, 4), "", "Paid"), cell(usd(b.refund, 4), "", "Back"), cell(usd(b.final, 4), "final"), el("td", { className: "opt" }, tx(b.tx))) : el("tr", {}, head, cell("did not buy"), cell(Number(r.bounty) ? `${usd(r.bounty, 4)} bonus` : "–"), cell("–"), cell("–", "opt"));
  }));
  const good = r.quotes.filter((q) => { try { return verifyQuote({ ...q, root: r.root, side: ASK }); } catch { return false; } }).length;
  const item = (ok, ...kids) => { const li = el("li", {}, ...kids); li.insertAdjacentHTML("afterbegin", ok ? CHECK : CROSS); return li; };
  $("proof").replaceChildren(
    item(good === N, `Your browser just checked the quotes itself: ${good} of ${N} match what the dealer locked in for the day.`),
    item(true, "The contract closed the minute in transaction ", tx(r.closeTx), ` on our test chain. The whole run took ${(r.ms / 1000).toFixed(1)} seconds, because we skip the 11 minute wait.`),
    item(r.priceLive, `Reference price ${usd(r.ref)} for NVDA, from the Chainlink feed on Robinhood Chain`, r.priceUpdatedAt ? `, updated ${ago(r.priceUpdatedAt)}.` : ".", r.priceLive ? "" : " The feed is not answering right now, so this is the last price we have."));
  document.title = `${usd(Number(r.fair) / r.shares)} for everyone · Evenfill`;
}
function history(r) {
  let list = memory.get("runs", []); if (r) { list = [{ at: Date.now(), back: Number(r.buyers[0].refund ?? 0), price: Number(r.fair) / r.shares }, ...list].slice(0, 5); memory.set("runs", list); }
  $("history").replaceChildren(...list.map((x) => el("li", {}, el("span", { textContent: ago(x.at / 1000) }), el("span", { textContent: x.back ? `${usd(x.back)} back to you` : "nothing to give back" }))));
  if (r) $("since").textContent = ""; else if (!list.length) $("since").textContent = "Run one and it shows up here, in this browser only.";
}
function adopt(r) { state.last = r; state.ref = BigInt(r.ref); state.leaf = r.quotes[0].leaf; }

async function runNow() {
  if (state.busy) return; state.busy = true; const b = $("run"); b.setAttribute("aria-busy", "true"); b.firstElementChild.textContent = "Buying…"; setStatus("Five buyers are sending their orders to the contract.");
  const sent = { depths: depths(), shares: Number($("shares").value), unused: $("unused").checked }; track("aha_action");
  try { const r = await call("/api/run", sent); adopt(r); receipt(r); history(r); track("result_shown"); if (await play(r)) setStatus(brief(r)); }
  catch (e) { setStatus(e.message); if (state.leaf) showAsked(); }
  finally { state.busy = false; b.removeAttribute("aria-busy"); b.firstElementChild.textContent = "Level the prices"; }
}
const touched = () => { if (!state.leaf || state.busy) return; state.run++; showAsked(); const d = depths(), m = Math.max(...d), i = d.indexOf(m); setStatus($("unused").checked ? `${NAMES[i]} ${i ? "is" : "are"} offered ${usd(priceOf(m))} and won't buy. Run it to see who finds out.` : `The lowest price is ${usd(priceOf(m))}. Run it, and everyone should end up there.`); };
tubes.forEach((t) => t.input.addEventListener("input", touched)); $("unused").addEventListener("change", touched); $("run").addEventListener("click", runNow);
$("share").addEventListener("click", async (e) => {
  const u = new URL(location.origin), b = e.currentTarget; u.search = new URLSearchParams({ d: depths().join("."), q: $("shares").value, u: $("unused").checked ? "1" : "0" }); track("share_click");
  try { await navigator.clipboard.writeText(u.href); b.textContent = "Link copied"; } catch { b.textContent = "Copy failed, use the address bar"; window.history.replaceState(null, "", u); } setTimeout(() => { b.textContent = "Copy a link to this minute"; }, 2200);
});

/* ---- ladder ---- */
const seed = crypto.getRandomValues(new Uint8Array(32)), tip = hex(tipOf(seed)), steps = Array.from({ length: K + 1 }, (_, d) => { const i = el("i"); i.style.height = `${100 - (d / K) * 82}%`; i.dataset.d = d; return i; }); $("steps").append(...steps); let walk = 0;
function rung() { walk++; const d = Number($("rung").value); steps.forEach((s, i) => { s.className = i === d ? "here" : ""; }); const code = hex(preimage(seed, d)); $("rung-out").textContent = `Your code: ${code.slice(0, 12)}…`; $("ladder-out").textContent = ""; }
$("rung").addEventListener("input", rung); $("steps").addEventListener("click", (e) => { if (e.target.dataset.d) { $("rung").value = e.target.dataset.d; rung(); } }); rung();
$("down").addEventListener("click", async () => {
  rung(); const id = walk, from = Number($("rung").value); let x = preimage(seed, from); for (let d = from - 1; d >= 0; d--) { x = hashN(x, 1); steps[d].className = "known"; if (d % 2 === 0) await wait(16); if (id !== walk) return; }
  $("ladder-out").textContent = from ? `Your code revealed all ${from} dearer prices, and the last one ${hex(x) === tip ? "matches" : "does not match"} what the dealer locked in.` : "This is the dearest price, the one the dealer locked in. There is nothing above it.";
});
$("up").addEventListener("click", async () => {
  rung(); const id = walk, d = Number($("rung").value), b = $("up"); if (d === K) { $("ladder-out").textContent = "This is the cheapest price the dealer can give."; return; }
  const want = hex(preimage(seed, d)), end = performance.now() + 1500; let n = 0, hit = 0; b.disabled = true; steps[d + 1].className = "here";
  while (performance.now() < end && id === walk) { for (let k = 0; k < 400; k++) { n++; if (hex(hashN(crypto.getRandomValues(new Uint8Array(32)), 1)) === want) hit++; } $("ladder-out").textContent = `${n.toLocaleString("en-US")} guesses at the next cheaper code, ${hit ? hit : "none"} right.`; await new Promise(requestAnimationFrame); }
  b.disabled = false; if (id === walk) $("ladder-out").textContent += " There are more possible codes than atoms in our galaxy.";
});

/* ---- tricks ---- */
const TRICKS = [["forge", "Make up a better price", "A buyer invents a code for a price the dealer never gave."], ["terms", "Show one friend better terms", "The dealer edits the day's locked terms for a single buyer."], ["reprice", "Move the reference price", "The dealer sets it again after the minute has opened."], ["bond", "Empty the deposit", "The dealer withdraws everything while refunds may still be owed."], ["bonus", "Report yourself for the bonus", "A buyer pays the high price, then reports their own cheaper quote."]];
const WHY = { BadPreimage: "that code does not match what the dealer locked in", BadProof: "these are not the terms the dealer locked in for the day", TooLate: "the minute has already started", BondTooSmall: "that money is locked for refunds" };
// Each trick is a pipe into the contract. The liquid runs when the trick is sent; the valve shuts only if the contract says no.
const PIPE = `<svg class="pipe" viewBox="0 10 220 68" aria-hidden="true"><rect class="bore" x="4" y="48" width="212" height="20"/><rect class="flow" x="4" y="50" width="212" height="16"/><path class="line" d="M4 48h212M4 68h212"/><rect class="part" x="1" y="42" width="5" height="32" rx="1.5"/><rect class="part" x="214" y="42" width="5" height="32" rx="1.5"/><path class="part" d="M113 46h6l3-12h12l3 12h6v24h-8q-7 5-14 0h-8z"/><rect class="flow in" x="114" y="50" width="28" height="16"/><path class="gate" d="M121 48h14l-3 20h-8z"/><rect class="part" x="109" y="42" width="5" height="32" rx="1.5"/><rect class="part" x="142" y="42" width="5" height="32" rx="1.5"/><g class="stem"><path class="line" d="M128 40V22"/><rect class="part" x="104" y="18" width="48" height="5" rx="2.5"/><circle class="knob" cx="128" cy="20.5" r="4"/></g></svg>`;
$("tricks").append(...TRICKS.map(([kind, title, text]) => {
  const verdict = el("p", { className: "verdict wait", textContent: "Not tried yet" }), b = el("button", { className: "line-btn", type: "button", textContent: "Try it" }); verdict.setAttribute("role", "status"); b.setAttribute("aria-label", `Try it: ${title}`); const pipe = el("div", { className: "pipe-box" }); pipe.innerHTML = PIPE;
  b.addEventListener("click", async () => {
    b.disabled = true; track("cheat"); verdict.className = "verdict wait"; verdict.textContent = "Sending it to the contract…"; pipe.dataset.s = "";  void pipe.offsetWidth; pipe.dataset.s = "sent"; const sent = performance.now();
    try {
      const r = await call("/api/cheat", { kind }); if (!still.matches) await wait(Math.max(0, 420 - (performance.now() - sent))); pipe.dataset.s = r.refused ? "shut" : "through"; verdict.className = "verdict"; const text = !r.refused ? "It worked. That is a bug, please tell us." : r.bonus !== undefined ? ` The report counts, but the bonus is ${usd(r.bonus)}. Bonuses start a minute later, once the dealer has had time to own up.` : ` ${WHY[r.error] ?? "the contract said no"}. `.replace(/^ ./, (c) => c.toUpperCase());
      verdict.innerHTML = r.refused ? CHECK : CROSS; const span = el("span", {}, r.refused ? el("b", { textContent: r.bonus !== undefined ? "No bonus." : "Blocked." }) : "", text); if (r.error) span.append(el("code", { textContent: r.error })); verdict.append(span);
    } catch (e) { verdict.textContent = e.message; pipe.dataset.s = ""; } b.disabled = false;
  });
  return el("li", {}, el("div", {}, el("h3", { textContent: title }), el("p", { textContent: text })), b, pipe, verdict);
}));

/* ---- measured gaps ---- */
const money = (v) => (v < 0.01 ? "less than a cent" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
async function gaps() {
  const { gaps: g, fills, from, to, volume, widest } = await call("/api/gaps"), mid = g[Math.floor((g.length - 1) / 2)], max = g.at(-1), canvas = $("dots"), c = canvas.getContext("2d"); let dots = [], near = null;
  $("data-text").textContent = `We read every purchase on Arcus, where dealers also quote stock tokens on Robinhood Chain, over the last ${Math.round((to - from) / 3600)} hours: ${fills.toLocaleString("en-US")} fills worth $${(volume / 1e6).toFixed(1)} million. In ${g.length} cases, two or more people traded the same token in the same direction in the same minute. The typical gap between their prices was ${(mid / 100).toFixed(3)}%, and part of that is just the market moving. So we promise no savings. Evenfill replaces trusting the dealer with a rule you can check.`;
  canvas.setAttribute("aria-label", `${g.length} dots, one per shared minute. Half of the gaps are under ${(mid / 100).toFixed(3)} percent, the widest is ${(max / 100).toFixed(2)} percent.`);
  const draw = () => {
    const b = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), W = b.width, H = b.height; canvas.width = W * d; canvas.height = H * d; c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H);
    const lo = Math.log10(0.02), hi = Math.log10(100), x = (v) => 10 + ((Math.log10(Math.max(v, 0.02)) - lo) / (hi - lo)) * (W - 20), R = Math.max(3.4, Math.min(6.5, W / 190)), floor = H - 40, stacks = new Map(); dots = [];
    c.strokeStyle = "#14251b"; c.lineWidth = 2; c.beginPath(); c.moveTo(0, floor + 3); c.lineTo(W, floor + 3); c.stroke(); c.font = '500 14px "Schibsted Grotesk", sans-serif'; c.fillStyle = "#3d5245";
    for (const [v, t] of [[0.02, "no gap"], [0.1, W < 600 ? "" : "0.001%"], [1, "0.01%"], [10, "0.1%"], [100, "1%"]]) { const px = x(v); c.textAlign = v === 0.02 ? "left" : v === 100 ? "right" : "center"; c.fillText(t, v === 0.02 ? 0 : v === 100 ? W : px, floor + 26); }
    for (const v of g) { const k = Math.round(x(v) / (R * 2.3)), n = stacks.get(k) ?? 0, per = Math.floor((floor - 10) / (R * 2.2)); stacks.set(k, n + 1); dots.push({ v, x: (k + Math.floor(n / per)) * R * 2.3, y: floor - R - (n % per) * R * 2.2 }); }
    { const px = x(mid), right = W < 600; c.strokeStyle = "#14251b"; c.lineWidth = 1.5; c.setLineDash([2, 6]); c.beginPath(); c.moveTo(px, 26); c.lineTo(px, floor); c.stroke(); c.setLineDash([]); c.fillStyle = "#14251b"; c.font = '600 15px "Schibsted Grotesk", sans-serif'; c.textAlign = right ? "center" : "left"; c.fillText(`typical gap ${(mid / 100).toFixed(3)}%`, right ? px : px - 4, 17); }
    for (const p of dots) { c.fillStyle = p === near || p.v === near?.v ? "#14251b" : "#86194a"; c.beginPath(); c.arc(Math.max(R, p.x), p.y, p === near ? R * 1.5 : R, 0, 7); c.fill(); }
  };
  canvas.addEventListener("pointermove", (e) => { const b = canvas.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let best = 900; const old = near; near = null; for (const p of dots) { const q = (p.x - mx) ** 2 + (p.y - my) ** 2; if (q < best) { best = q; near = p; } } if (near?.v !== old?.v) { const v = near?.v; draw(); near = dots.find((p) => p.v === v) ?? null; $("dot-tip").textContent = near ? `Same token, same minute: the worst price was ${(near.v / 100).toFixed(3)}% above the best.` : hint; } });
  const hint = "Each dot is one minute that several people shared. Point at one to read it."; $("dot-tip").textContent = hint; new ResizeObserver(draw).observe(canvas); document.fonts.ready.then(draw);
  const order = () => { const v = 10 ** Number($("order").value), round = 10 ** (Math.floor(Math.log10(v)) - 1), n = Math.round(v / round) * round; $("order").setAttribute("aria-valuetext", `$${n.toLocaleString("en-US")}`); $("calc-out").textContent = `On $${n.toLocaleString("en-US")}, the typical gap is ${money((n * mid) / 1e4)} and the widest one we saw is ${money((n * max) / 1e4)}.`; };
  $("order").addEventListener("input", order); order();
  if (widest) { const link = (h, t) => el("a", { href: `https://robinhoodchain.blockscout.com/tx/${h}`, textContent: t, target: "_blank", rel: "noopener" }), at = new Date(widest.minute * 1000), p = (v) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); $("today").hidden = false; $("today-text").append(`${widest.people} people ${widest.buying ? "bought" : "sold"} ${widest.symbol ?? "a token"} on Arcus within the minute of ${at.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. `, link(widest.bestTx, `One got ${p(widest.best)}`), ", ", link(widest.worstTx, `another ${p(widest.worst)}`), `, a gap of ${(widest.bps / 100).toFixed(2)}%. On that order it came to ${money(widest.extra)}. This updates every few minutes.`); }
}
gaps().catch(() => { $("data-text").textContent = "The measurements did not load. Reload the page to try again."; });

/* ---- the surface of the receipt moves when the page does ---- */
{ const path = $("wave"); let y0 = scrollY, push = 0, on = false, seen = false;
  const frame = (n) => { if (!seen || still.matches) { on = false; return; } push = push * 0.95 + (scrollY - y0) * 0.05; y0 = scrollY; const a = Math.max(-18, Math.min(18, push)) + 7, t = n / 900, y = (i) => 30 + Math.sin(i * 0.8 + t) * a + Math.sin(i * 1.5 - t * 1.3) * a * 0.3; let d = `M0 ${y(0)}`; for (let i = 0; i < 12; i++) d += `C${i * 100 + 33} ${(y(i) + (y(i + 1) - y(i - 1)) / 6).toFixed(1)} ${i * 100 + 67} ${(y(i + 1) - (y(i + 2) - y(i)) / 6).toFixed(1)} ${i * 100 + 100} ${y(i + 1).toFixed(1)}`; path.setAttribute("d", `${d}V60H0Z`); requestAnimationFrame(frame); };
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen && !on) { on = true; y0 = scrollY; requestAnimationFrame(frame); } }).observe(path.ownerSVGElement); }

/* ---- start ---- */
const visits = memory.get("visit", null); track(visits ? "return_visit" : "visit"); history();
try {
  const r = await call("/api/latest"); adopt(r); const q = new URLSearchParams(location.search), d = q.get("d")?.split(".").map(Number), shared = d?.length === N && d.every((v) => Number.isInteger(v) && v >= 0 && v <= K);
  if (visits) $("since").textContent = `Since your last visit, ${ago(visits.at / 1000)}, NVDA went from ${usd(visits.ref)} to ${usd(r.ref)}.`; memory.set("visit", { at: Date.now(), ref: r.ref });
  const set = (ds, s, u) => { tubes.forEach((t, i) => { t.input.value = K - ds[i]; }); $("shares").value = s; $("unused").checked = u; };
  if (shared) { set(d, /^[1-5]$/.test(q.get("q")) ? q.get("q") : "1", q.get("u") === "1"); tubes.forEach((_, i) => bench.set(i, { toDepth: d[i] }, true)); await runNow(); }
  else { set(r.buyers.map((b) => b.depth), String(r.shares), r.unused); receipt(r); $("receipt-why").prepend("From an example minute. "); const id = ++state.run; r.buyers.forEach((b, i) => { bench.set(i, { toDepth: b.depth, toFill: 0 }, true); tubes[i].price.textContent = usd(priceOf(b.depth)); }); for (const i of tubes.keys()) { await wait(90); if (id === state.run) bench.set(i, { toFill: 1 }); } await wait(500); if (id === state.run) showAsked(); setStatus("Five buyers, five prices, all in the same minute. Drag any level, or level them now."); }
} catch (e) { setStatus(e.message); $("h-receipt").textContent = "The test chain is not answering"; $("receipt-why").textContent = "Start it again and reload this page."; }

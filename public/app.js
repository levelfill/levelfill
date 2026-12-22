import { ASK, K, amountOf, hashN, hex, preimage, tipOf, verifyQuote } from "/chain.mjs";
const still = matchMedia("(prefers-reduced-motion: reduce)");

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
const memory = { get(k, d) { try { return JSON.parse(localStorage.getItem("levelfill:" + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("levelfill:" + k, JSON.stringify(v)); } catch { /* private mode */ } } };

/* ---- the five chains ---- */
const benchBox = $("bench"), hang = benchBox.querySelector(".hang");
const tubes = NAMES.map((name, i) => {
  const who = el("span", { className: "who", textContent: name }), price = el("span", { className: "price", textContent: "…" }), back = el("span", { className: "back" }), tag = el("div", { className: "tag" }, who, price, back);
  const input = el("input", { type: "range", min: 0, max: K, step: 1, value: K - [10, 6, 14, 9, 40][i] }); input.setAttribute("aria-label", `${name}: price asked per share`); input.setAttribute("aria-orientation", "vertical");
  const box = el("div", { className: "tube" }, input, tag); document.querySelector(".tubes").append(box); return { box, tag, who, price, input, back, depth: () => K - input.value, want: {} };
});
const state = { busy: false, last: null, ref: null, leaf: null, run: 0 }; let iron = null, best = null, calm = 0;
const ask = (i, to, jump) => { Object.assign(tubes[i].want, to); iron?.set(i, to, jump); if (!iron) place(); };
const level = (b, c) => { best = b; calm = c; if (iron) { iron.best = b; iron.toCalm = c; iron.wake(); } };
let size = 92, span = [0, 1];
/** The sliders lie exactly over the weights. Same arithmetic as stage() in src/scene.js. */
function measure() { size = +getComputedStyle(hang).getPropertyValue("--size") || 92; const a = hang.offsetTop + size * 0.75, b = hang.offsetTop + hang.offsetHeight - size * 1.15, th = size * 1.5; span = [a, b]; tubes.forEach((t) => { t.input.style.top = `${a - th / 2 + size * 0.18}px`; t.input.style.height = `${b - a + th}px`; }); place(); }
const tagAt = (i, y) => { tubes[i].tag.style.transform = `translateY(${y.toFixed(1)}px)`; };
const place = () => { if (!iron) tubes.forEach((t, i) => tagAt(i, span[0] + ((span[1] - span[0]) * (t.want.depth ?? t.depth())) / K - size * 1.25)); };
new ResizeObserver(measure).observe(benchBox); measure();
const links = [...document.querySelectorAll("nav a")], onFrame = (list) => {
  const top = benchBox.getBoundingClientRect().top, near = iron.near; if (top > -innerHeight) list.forEach((c, i) => { const y = span[0] + ((span[1] - span[0]) * c.depth) / K; tagAt(i, y - size * 1.25 + (1 - c.drop) * innerHeight * 1.15); });
  if (near?.dataset.say !== undefined && near.dataset.say) iron.say(near.dataset.say); const id = near?.closest("section")?.id; links.forEach((a) => { if (a.hash === "#" + id) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
};
async function raise() { // the page works without it; the iron arrives when the browser has time
  try {
    const { Vessels } = await import("/scene.js?v=27"); await document.fonts.load('700 100px "Host Grotesk"').catch(() => {}); iron = new Vessels($("stage"), { onFrame: (l) => iron && onFrame(l) });
    tubes.forEach((t, i) => { iron.set(i, { depth: t.want.depth ?? t.depth(), drop: 0 }, true); iron.set(i, { ...t.want, drop: 1 }); }); iron.best = best; iron.toCalm = calm; rung(); document.documentElement.classList.add("gl"); iron.wake();
  } catch (e) { iron = null; console.info("3D scene is off:", e.message); place(); }
}
const depths = () => tubes.map((t) => t.depth()), priceOf = (d, shares = 1) => amountOf(ASK, state.leaf, state.ref, d, BigInt(shares) * E18);
const setStatus = (text) => { $("status").textContent = text; };

function showAsked() {
  const d = depths(), min = Math.max(...d), leaver = $("unused").checked ? d.indexOf(min) : -1, mixed = new Set(d).size > 1; level(min, 0);
  tubes.forEach((t, i) => { const p = usd(priceOf(d[i])); t.price.textContent = p; t.back.replaceChildren(...(i === d.indexOf(min) && mixed ? ["best price"] : [])); t.input.setAttribute("aria-valuetext", p); ask(i, { depth: d[i], warm: i === d.indexOf(min) && mixed ? 1 : 0, gone: i === leaver ? 1 : 0 }); });
}
function tween(from, to, ms, paint) { const id = state.run, t0 = performance.now(); if (still.matches) return paint(to); const f = (n) => { if (id !== state.run) return; const k = Math.min(1, (n - t0) / ms); paint(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); }
const back = (i, v, word) => tubes[i].back.replaceChildren(usd(v), el("span", { textContent: ` ${word}` }));
/** Purchases first, then the refund: the order is the explanation. */
async function play(r) {
  const id = ++state.run, share = (v) => Number(v) / r.shares; level(null, 0);
  r.buyers.forEach((b, i) => { const t = tubes[i]; t.back.textContent = ""; t.price.textContent = usd(share(b.paid ?? b.offered)); ask(i, { depth: b.depth, warm: 0, gone: b.bought ? 0 : 1 }); });
  for (const [i, b] of r.buyers.entries()) { await wait(110); if (id !== state.run) return false; if (b.bought && iron && !still.matches) iron.list[i].jv += 3; }
  await wait(480); if (id !== state.run) return false; level(r.best, 1);
  r.buyers.forEach((b, i) => {
    if (!b.bought) { tubes[i].price.replaceChildren(usd(share(b.offered)), el("small", { textContent: "walked away" })); if (Number(r.bounty)) back(i, r.bounty, "bonus"); return; }
    ask(i, { depth: r.best, warm: 1 });
    tween(share(b.paid), share(b.final), 900, (v) => { tubes[i].price.textContent = usd(v); }); tubes[i].input.setAttribute("aria-valuetext", `asked ${usd(share(b.paid))}, ended at ${usd(share(b.final))}`);
    if (Number(b.refund) >= 5000) back(i, b.refund, "back");
  });
  return true;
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
  return r.unused ? `${NAMES[i]} walked away from ${per}, and the others still got that price.` : `${NAMES[i]} paid ${per}, so everyone else got the difference back.`;
};
const ago = (s) => { const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60)); return m < 1 ? "just now" : m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago`; };
const tx = (h) => h ? el("code", { textContent: h.slice(0, 10), title: h }) : "sent by someone else on the test chain"; // anyone may close a minute first

function receipt(r) {
  const bought = r.buyers.filter((b) => b.bought).length; $("h-receipt").textContent = `${COUNT[bought]} buyers, one price: ${usd(Number(r.fair) / r.shares)} a share`; $("receipt-why").textContent = explain(r); $("say-price").dataset.say = usd(Number(r.fair) / r.shares); iron?.wake();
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
  document.title = `${usd(Number(r.fair) / r.shares)} for everyone · Levelfill`;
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
  try { const r = await call("/api/run", sent); adopt(r); receipt(r); history(r); track("result_shown"); if (await play(r)) { setStatus(brief(r)); $("see").hidden = false; } }
  catch (e) { setStatus(e.message); if (state.leaf) showAsked(); }
  finally { state.busy = false; b.removeAttribute("aria-busy"); b.firstElementChild.textContent = "Level the prices"; }
}
$("top-run").addEventListener("click", () => void runNow());
new IntersectionObserver(([e]) => $("top-run").classList.toggle("away", e.isIntersecting)).observe($("run"));
const touched = () => { if (!state.leaf || state.busy) return; state.run++; $("see").hidden = true; showAsked(); const d = depths(), m = Math.max(...d), i = d.indexOf(m); setStatus($("unused").checked ? `${NAMES[i]} ${i ? "is" : "are"} offered ${usd(priceOf(m))} and won't buy. Level them to see who finds out.` : `The lowest price is ${usd(priceOf(m))}. Level them, and everyone should end up there.`); };
tubes.forEach((t) => t.input.addEventListener("input", touched)); $("unused").addEventListener("change", touched); $("run").addEventListener("click", runNow);
$("share").addEventListener("click", async (e) => {
  const u = new URL(location.origin), b = e.currentTarget; u.search = new URLSearchParams({ d: depths().join("."), q: $("shares").value, u: $("unused").checked ? "1" : "0" }); track("share_click");
  try { await navigator.clipboard.writeText(u.href); b.textContent = "Link copied"; } catch { b.textContent = "Copy failed, use the address bar"; window.history.replaceState(null, "", u); } setTimeout(() => { b.textContent = "Copy a link to this minute"; }, 2200);
});

/* ---- ladder ---- */
const seed = crypto.getRandomValues(new Uint8Array(32)), tip = hex(tipOf(seed)), steps = Array.from({ length: K + 1 }, (_, d) => { const i = el("i"); i.style.height = `${100 - (d / K) * 82}%`; i.dataset.d = d; return i; }); $("steps").append(...steps); let walk = 0;
function rung() { walk++; const d = Number($("rung").value); steps.forEach((s, i) => { s.className = i === d ? "here" : ""; }); const code = hex(preimage(seed, d)); const price = state.leaf ? usd(priceOf(d)) : ""; $("rung-out").textContent = `${price} · code ${code.slice(0, 8)}…`; $("rung").setAttribute("aria-valuetext", price); $("ladder-out").textContent = "Pick a link, then try to go up the chain and down the chain."; if (iron) { iron.toHeld = d; iron.lit = -1; iron.wake(); } }
$("rung").addEventListener("input", rung); $("steps").addEventListener("click", (e) => { if (e.target.dataset.d) { $("rung").value = e.target.dataset.d; rung(); } }); rung();
$("down").addEventListener("click", async () => {
  rung(); const id = walk, from = Number($("rung").value); let x = preimage(seed, from); for (let d = from - 1; d >= 0; d--) { x = hashN(x, 1); steps[d].className = "known"; if (iron) { iron.lit = d; iron.toHeld = d + Math.min(from - d, 3); iron.wake(); } await wait(26); if (id !== walk) return; }
  if (iron) { await wait(700); if (id !== walk) return; iron.toHeld = from; }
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
// Each trick pulls at its own chain. The chain springs back because the contract holds it.
let pulls = Promise.resolve(); // one at a time, like the chain
$("tricks").append(...TRICKS.map(([kind, title, text], i) => {
  const verdict = el("p", { className: "verdict wait", textContent: "Not tried yet" }), b = el("button", { className: "pill ghost", type: "button", textContent: "Pull" }); verdict.setAttribute("role", "status"); b.setAttribute("aria-label", `Pull: ${title}`);
  const li = el("li", { className: "glass" }, el("h3", { textContent: title }), el("p", { textContent: text }), b, verdict);
  b.addEventListener("click", () => {
    b.disabled = true; track("cheat"); li.classList.remove("held"); verdict.className = "verdict wait"; verdict.textContent = "Asking the contract…";
    pulls = pulls.then(async () => {
      try {
        const r = await call("/api/cheat", { kind }); iron?.yank(i); setTimeout(() => iron?.set(i, { warm: 0 }), 900); li.classList.toggle("held", r.refused); verdict.className = "verdict";
        const text = !r.refused ? "It worked. That is a bug, please tell us." : r.bonus !== undefined ? `The report counts, but the bonus is ${usd(r.bonus)}. Bonuses start a minute later, once the dealer has had time to own up.` : `${WHY[r.error] ?? "the contract said no"}. `.replace(/^./, (c) => c.toUpperCase());
        verdict.replaceChildren(...(r.refused ? [el("b", { textContent: r.bonus !== undefined ? "No bonus." : "Blocked." })] : []), text, ...(r.error ? [el("code", { textContent: r.error })] : []));
      } catch (e) { verdict.textContent = e.message; } b.disabled = false;
    });
  });
  return li;
}));

/* ---- measured gaps ---- */
const money = (v) => (v < 0.01 ? "less than a cent" : "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
async function gaps() {
  const { gaps: g, fills, from, to, volume, widest, stock: st } = await call("/api/gaps"), mid = g[Math.floor((g.length - 1) / 2)], max = g.at(-1), canvas = $("dots"), c = canvas.getContext("2d"); let dots = [], near = null;
  $("data-text").textContent = `We read every purchase on Arcus, where dealers also quote stock tokens on Robinhood Chain, over the last ${Math.round((to - from) / 3600)} hours: ${fills.toLocaleString("en-US")} fills worth $${(volume / 1e6).toFixed(1)} million. In ${g.length} cases, two or more people traded the same token in the same direction in the same minute. The typical gap between their prices was ${(mid / 100).toFixed(3)}%, and part of that is just the market moving.${st?.trades >= 20 ? ` Against each stock's own price that minute, the middle trade was ${Math.abs(st.medianBps) < 0.5 ? "the same as the stock" : `${(Math.abs(st.medianBps) / 100).toFixed(3)}% ${st.medianBps > 0 ? "worse" : "better"}`}, and ${st.far} of ${st.trades.toLocaleString("en-US")} were more than 0.5% worse.` : ""} So we promise no savings. Levelfill replaces trusting the dealer with a rule you can check.`;
  canvas.setAttribute("aria-label", `${g.length} dots, one per shared minute. Half of the gaps are under ${(mid / 100).toFixed(3)} percent, the widest is ${(max / 100).toFixed(2)} percent.`);
  const draw = () => {
    const b = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), W = b.width, H = b.height; canvas.width = W * d; canvas.height = H * d; c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H);
    const lo = Math.log10(0.02), hi = Math.log10(100), x = (v) => 10 + ((Math.log10(Math.max(v, 0.02)) - lo) / (hi - lo)) * (W - 20), R = Math.max(3.4, Math.min(6.5, W / 190)), floor = H - 40, stacks = new Map(); dots = [];
    c.strokeStyle = "#0e1a1d59"; c.lineWidth = 1; c.beginPath(); c.moveTo(0, floor + 3); c.lineTo(W, floor + 3); c.stroke(); c.font = '500 14px "Host Grotesk", sans-serif'; c.fillStyle = "#4b5a5e";
    for (const [v, t] of [[0.02, "no gap"], [0.1, W < 600 ? "" : "0.001%"], [1, "0.01%"], [10, "0.1%"], [100, "1%"]]) { const px = x(v); c.textAlign = v === 0.02 ? "left" : v === 100 ? "right" : "center"; c.fillText(t, v === 0.02 ? 0 : v === 100 ? W : px, floor + 26); }
    for (const v of g) { const k = Math.round(x(v) / (R * 2.3)), n = stacks.get(k) ?? 0, per = Math.floor((floor - 10) / (R * 2.2)); stacks.set(k, n + 1); dots.push({ v, x: (k + Math.floor(n / per)) * R * 2.3, y: floor - R - (n % per) * R * 2.2 }); }
    { const px = x(mid), right = W < 600; c.strokeStyle = "#d6342c"; c.lineWidth = 1.5; c.setLineDash([2, 6]); c.beginPath(); c.moveTo(px, 26); c.lineTo(px, floor); c.stroke(); c.setLineDash([]); c.fillStyle = "#c22d24"; c.font = '600 15px "Host Grotesk", sans-serif'; c.textAlign = right ? "center" : "left"; c.fillText(`typical gap ${(mid / 100).toFixed(3)}%`, right ? px : px - 4, 17); }
    for (const p of dots) { c.fillStyle = p === near || p.v === near?.v ? "#c22d24" : "#2aa3b0"; c.beginPath(); c.arc(Math.max(R, p.x), p.y, p === near ? R * 1.5 : R, 0, 7); c.fill(); }
  };
  canvas.addEventListener("pointermove", (e) => { const b = canvas.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let best = 900; const old = near; near = null; for (const p of dots) { const q = (p.x - mx) ** 2 + (p.y - my) ** 2; if (q < best) { best = q; near = p; } } if (near?.v !== old?.v) { const v = near?.v; draw(); near = dots.find((p) => p.v === v) ?? null; $("dot-tip").textContent = near ? `Same token, same minute: the worst price was ${(near.v / 100).toFixed(3)}% above the best.` : hint; } });
  const hint = "Each dot is one minute that several people shared. Point at one to read it."; $("dot-tip").textContent = hint; new ResizeObserver(draw).observe(canvas); document.fonts.ready.then(draw);
  const order = () => { const v = 10 ** Number($("order").value), round = 10 ** (Math.floor(Math.log10(v)) - 1), n = Math.round(v / round) * round; $("order").setAttribute("aria-valuetext", `$${n.toLocaleString("en-US")}`); $("calc-out").textContent = `On $${n.toLocaleString("en-US")}, the typical gap is ${money((n * mid) / 1e4)} and the widest one we saw in ${Math.round((to - from) / 86400)} days is ${money((n * max) / 1e4)}.`; };
  $("order").addEventListener("input", order); order();
  if (widest) { const link = (h, t) => el("a", { href: `https://robinhoodchain.blockscout.com/tx/${h}`, textContent: t, target: "_blank", rel: "noopener" }), at = new Date(widest.minute * 1000), p = (v) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); $("today").hidden = false; $("today-text").append(`${widest.people} people ${widest.buying ? "bought" : "sold"} ${widest.symbol ?? "a token"} on Arcus within the minute of ${at.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. `, link(widest.bestTx, `One got ${p(widest.best)}`), ", ", link(widest.worstTx, `another ${p(widest.worst)}`), `, a gap of ${(widest.bps / 100).toFixed(2)}%. On that order it came to ${money(widest.extra)}. We last read Arcus at ${new Date(to * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`); }
}
gaps().catch(() => { $("data-text").textContent = "The measurements did not load. Reload the page to try again."; });

/* ---- your own trades on Arcus ---- */
const ADDR = /^0x[0-9a-fA-F]{40}$/, short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`, cents = (v) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v > 0 && v < 0.01 ? 4 : 2 });
const when = (s) => new Date(s * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const txLink = (h, t) => el("a", { href: `https://robinhoodchain.blockscout.com/tx/${h}`, textContent: t, target: "_blank", rel: "noopener" });
let checking = false;
/** The trades that cost the most: against other people that minute, and against the stock's own price. */
function showRows(w) {
  const cell = (label, kid, className = "") => { const td = el("td", { className }, kid); td.dataset.l = label; return td; };
  $("w-rows").replaceChildren(...w.rows.map((r, i) => {
    const row = el("tr", {}, el("th", { scope: "row" }, `${r.buying ? "Bought" : "Sold"} ${r.symbol}`), cell("When", when(r.ts)), cell("You", txLink(r.tx, cents(r.price))),
      cell("Best", r.worse ? txLink(r.bestTx, cents(r.best)) : "—"), cell("Difference", r.worse ? `${cents(r.extra)} (${(r.bps / 100).toFixed(2)}%)` : "—", r.worse ? "bad" : ""),
      cell("Stock price", r.stockPrice == null ? "—" : cents(r.stockPrice)), cell("Vs the stock", r.stockBps == null ? "—" : r.stockBps > 0 ? `${cents(r.overStock)} (${(r.stockBps / 100).toFixed(2)}%)` : "no worse", r.stockBps > 0 ? "bad" : ""));
    row.style.animationDelay = `${i * 40}ms`; return row;
  }));
  $("w-table").hidden = false; $("w-table").setAttribute("aria-label", "Your trades that cost the most");
}

async function checkWallet(address, how) {
  if (checking) return; const input = $("addr"), big = $("w-big"), why = $("w-why"), btn = $("check");
  if (!ADDR.test(address)) { input.setAttribute("aria-invalid", "true"); $("w-out").classList.remove("idle"); big.textContent = "That is not a wallet address."; why.textContent = "It starts with 0x and has 40 more letters and digits. Copy it from your wallet app."; $("w-table").hidden = true; input.focus(); return; }
  input.removeAttribute("aria-invalid"); input.value = address; checking = true; $("w-share").hidden = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Reading Arcus…"; $("w-out").classList.remove("idle"); big.classList.add("wait");
  const saved = memory.get("wallet", null), since = saved?.address?.toLowerCase() === address.toLowerCase() ? saved.to : undefined;
  try {
    const w = await call("/api/wallet", { address, ...(since ? { since } : {}) }), days = Math.max(1, Math.round((w.to - w.from) / 86400)), span = `the last ${days} day${days > 1 ? "s" : ""}`;
    track(how); memory.set("wallet", { address, to: w.to }); $("forget").hidden = false; big.classList.remove("wait"); why.replaceChildren(); $("w-rows").replaceChildren();
    const fresh = w.since ? (w.since.trades ? `Since you last checked, ${short(address)} made ${w.since.trades} trade${w.since.trades > 1 ? "s" : ""}${w.since.worse ? `, and ${w.since.worse} came out worse than someone else's that minute (${cents(w.since.extra)})` : ", none worse than anyone else's that minute"}. ` : `No new trades since you last checked, ${ago(saved.to)}. `) : "";
    if (!w.trades) { big.textContent = `No Arcus trades from ${short(address)} in ${span}.`; why.textContent = fresh + "We only read Arcus, against USDG. If you trade through an app that buys for you, its address may show up instead of yours."; $("w-table").hidden = true; return; }
    const st = w.stock, stockSays = st?.trades ? ` Against the stock's own price that minute, ${st.worse ? `${st.worse} of ${st.trades} trades made while the stock market was open came out worse, ${cents(st.over)} in all` : `none of ${st.trades} trades made while the stock market was open came out worse`}.` : " None of these trades was made while we were reading the stock's own price (the market was closed, or it was before 20 December), so there is no stock comparison for them.";
    if (!w.worse) {
      big.textContent = w.shared ? `In ${w.shared} shared minute${w.shared > 1 ? "s" : ""}, nobody got a better price than you.` : `None of your ${w.trades} trades shared a minute with anyone else.`;
      why.textContent = fresh + `We read ${w.trades} trade${w.trades > 1 ? "s" : ""} worth ${cents(w.volume)} in ${span}. ${w.shared ? "Every time someone traded the same token the same way in the same minute, your price was as good or better." : "With nobody else in the same minute, there is nothing to compare, and nothing Levelfill would change."}${stockSays}`;
      if (w.rows.length) showRows(w); else $("w-table").hidden = true;
      if (w.shared) showShare(address, `In ${w.shared} minute${w.shared > 1 ? "s" : ""} where others traded the same stock token on Robinhood Chain, nobody got a better price than me.`); return;
    }
    big.textContent = `${w.worse} of your ${w.trades} trades got a worse price than someone else that minute: ${cents(w.extra)} in all.`;
    why.append(fresh, `That is out of ${cents(w.volume)} traded in ${span}, so `, el("b", { textContent: `${((w.extra / w.volume) * 100).toFixed(3)}%` }), ". Prices also move within a minute, so part of this is the market, not the dealer. On Levelfill, a buyer in a minute where someone got a cheaper price from the same dealer gets the difference back.", stockSays);
    showRows(w);
    showShare(address, `${w.worse} of my ${w.trades} stock token trades on Robinhood Chain got a worse price than someone else in the same minute: ${cents(w.extra)} in all.`);
  } catch (e) { big.classList.remove("wait"); big.textContent = "We could not read that wallet."; why.textContent = e.message; $("w-table").hidden = true; }
  finally { checking = false; btn.removeAttribute("aria-busy"); btn.textContent = "Check my trades"; }
}
// Wallets announce themselves (EIP-6963); window.ethereum is the fallback for older ones. We only ask for the address.
const providers = new Map(); addEventListener("eip6963:announceProvider", (e) => providers.set(e.detail.info.uuid, e.detail)); dispatchEvent(new Event("eip6963:requestProvider"));
async function connectWith(provider, label) {
  const btn = $("connect"); btn.setAttribute("aria-busy", "true"); btn.textContent = `Waiting for ${label}…`;
  try { const [a] = await provider.request({ method: "eth_requestAccounts" }); $("wallets").hidden = true; if (a) await checkWallet(a, "wallet_connect"); }
  catch (e) { $("w-out").classList.remove("idle"); $("w-big").textContent = e?.code === 4001 ? "You said no in your wallet, so nothing was read." : "Your wallet did not answer."; $("w-why").textContent = "You can paste the address instead."; $("w-table").hidden = true; }
  finally { btn.removeAttribute("aria-busy"); btn.textContent = "Connect wallet"; }
}
$("connect").addEventListener("click", () => {
  const list = [...providers.values()];
  if (list.length > 1) { $("wallets").replaceChildren(...list.map(({ info, provider }) => { const b = el("button", { type: "button", className: "pill ghost" }, el("img", { src: /^data:image\/(svg\+xml|png|webp);/.test(info.icon) ? info.icon : "", alt: "" }), info.name); b.addEventListener("click", () => connectWith(provider, info.name)); return b; })); $("wallets").hidden = false; $("wallets").firstChild.focus(); return; }
  const one = list[0]?.provider ?? window.ethereum;
  if (one) return connectWith(one, list[0]?.info.name ?? "your wallet");
  $("w-out").classList.remove("idle"); $("w-big").textContent = "No wallet found in this browser."; $("w-why").textContent = "Paste your address instead. Checking needs no signature."; $("w-table").hidden = true; $("addr").focus();
});
$("lookup").addEventListener("submit", (e) => { e.preventDefault(); checkWallet($("addr").value.trim(), "wallet_check"); });
$("addr").addEventListener("input", () => $("addr").removeAttribute("aria-invalid"));
$("forget").addEventListener("click", () => { try { localStorage.removeItem("levelfill:wallet"); } catch { /* private mode */ } $("addr").value = ""; $("forget").hidden = true; $("w-out").classList.add("idle"); $("addr").focus(); });
$("w-out").classList.add("idle");
// Sharing a result: the post names no address; the copied link carries it after "#", which browsers never send to a server.
function showShare(address, line) {
  $("w-x").href = `https://x.com/intent/post?text=${encodeURIComponent(`${line} Check yours:`)}&url=${encodeURIComponent(`${location.origin}/#yours`)}&via=levelfillrh`;
  $("w-copy").dataset.link = `${location.origin}/#w=${address}`; $("w-copy").textContent = "Copy a link to this check"; $("w-csv").dataset.address = address; $("w-csv").textContent = "Download every trade (CSV)"; $("w-share").hidden = false;
}
$("w-copy").addEventListener("click", async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText(b.dataset.link); b.textContent = "Link copied"; track("wallet_copy"); } catch { b.textContent = "Copy failed: select the address above instead"; } }); // currentTarget is gone after an await
$("w-x").addEventListener("click", () => track("wallet_share"));
// Every trade the wallet made in the window, as a spreadsheet: made in this browser, never stored on our side.
$("w-csv").addEventListener("click", async (e) => {
  const b = e.currentTarget, address = b.dataset.address; b.setAttribute("aria-busy", "true"); b.textContent = "Preparing…";
  try {
    const w = await call("/api/wallet", { address, all: true }), q = (v) => `"${String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""')}"`; // a leading = + - @ would run as a formula in a spreadsheet
    const lines = [["time_utc", "side", "token", "usd", "price", "best_same_minute_by_others", "worse_by_usd", "stock_price_that_minute", "worse_than_stock_bps", "worse_than_stock_usd", "tx"].join(","), ...w.rows.map((r) => [new Date(r.ts * 1000).toISOString(), r.buying ? "buy" : "sell", r.symbol, r.usd.toFixed(2), r.price.toFixed(6), r.best?.toFixed(6) ?? "", r.extra.toFixed(4), r.stockPrice?.toFixed(6) ?? "", r.stockBps ?? "", r.stockBps == null ? "" : r.overStock.toFixed(4), r.tx].map(q).join(","))];
    const a = el("a", { href: URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })), download: `levelfill-${address.slice(0, 8)}-trades.csv` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    b.textContent = `Downloaded ${w.rows.length} trades`; track("wallet_csv");
  } catch (err) { b.textContent = "Download failed, try again"; } finally { b.removeAttribute("aria-busy"); }
});
{
  const linked = /^#w=(0x[0-9a-fA-F]{40})$/.exec(location.hash)?.[1], saved = memory.get("wallet", null);
  if (linked) { $("yours").scrollIntoView(); checkWallet(linked, "wallet_link"); }
  else if (saved?.address && ADDR.test(saved.address)) { $("addr").value = saved.address; $("forget").hidden = false; checkWallet(saved.address, "wallet_return"); }
}

/* ---- buy with your own wallet, on the test chain ---- */
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms)), plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`, txShort = (h) => `${h.slice(0, 10)}…${h.slice(-4)}`;
const step = (name, state, note) => { const li = document.querySelector(`#buy-steps [data-step=${name}]`); li.dataset.state = state; li.querySelector("small")?.remove(); if (note) li.append(el("small", { textContent: note })); };
let buying = false, deal = null, lastWallet = null;
function pickWallet(box, go, none) {
  const list = [...providers.values()];
  if (list.length > 1) { box.replaceChildren(...list.map(({ info, provider }) => { const b = el("button", { type: "button", className: "pill ghost" }, el("img", { src: /^data:image\/(svg\+xml|png|webp);/.test(info.icon) ? info.icon : "", alt: "" }), info.name); b.addEventListener("click", () => go(provider)); return b; })); box.hidden = false; box.firstChild.focus(); return; }
  const one = list[0]?.provider ?? window.ethereum; if (one) go(one); else none();
}
async function buyWith(provider) {
  if (buying) return; buying = true; deal = null;
  const btn = $("buy-go"), big = $("buy-big"), why = $("buy-why"), shares = Number($("buy-shares").value), size = BigInt(shares) * E18, n = plural(shares, "share");
  btn.setAttribute("aria-busy", "true"); btn.textContent = "Working…"; $("buy-wallets").hidden = true; $("buy-steps").hidden = false; $("buy-after").hidden = true; $("buy-claim").hidden = false; $("buy-watch").disabled = false; $("buy-watch").textContent = "Show NVDA and USDG in my wallet"; $("buy-out").classList.add("idle"); big.textContent = why.textContent = "";
  document.querySelectorAll("#buy-steps li").forEach((li) => { delete li.dataset.state; li.querySelector("small")?.remove(); });
  let at = "chain";
  try {
    step("chain", "now", "Check your wallet: it may ask to connect and to add the test chain.");
    const [{ WalletTrade }, chain] = await Promise.all([import("/trade.js?v=1"), call("/api/chain")]), w = new WalletTrade(provider, chain);
    await w.connect(); await w.useChain(); step("chain", "done", `Connected as ${short(w.me)}.`); track("buy_start");
    at = "quote"; step("quote", "now", "The dealer is opening a minute for you. If someone else is mid-purchase, this waits for them.");
    const t = await call("/api/trade", { taker: w.me, shares }), q = await w.check(t.quote, size);
    step("quote", "done", `${usd(q.price)} for ${n}. Proof, price and the dealer's signature check out.`);
    at = "approve"; step("approve", "now", "Sign in your wallet.");
    let asked = false; const tx = await w.buy(q, (s) => { if (s === "approve") asked = true; else { step("approve", "done", asked ? "Allowed." : "Already allowed earlier."); at = "fill"; step("fill", "now", "Sign in your wallet."); } });
    step("fill", "done", `You paid ${usd(q.price)}. Transaction ${txShort(tx)}.`);
    at = "close"; step("close", "now", "The dealer reveals its best price for the minute, and the contract settles it.");
    let st = { status: "open" }, misses = 0; // a dropped answer or two is retried, not fatal
    do { await pause(1000); try { st = await call("/api/trade/status", { taker: w.me }); misses = 0; } catch (e) { if (++misses > 5) throw e; } } while (st.status === "open" || st.status === "starting");
    if (st.status !== "closed") throw new Error(st.error ?? "The minute closed before your purchase landed. Nothing was bought; try again.");
    const cheaper = t.others.reduce((a, b) => (BigInt(b.paid) < BigInt(a.paid) ? b : a)), owed = await w.owed(t.slot);
    step("close", "done", `${cheaper.name} paid ${usd(cheaper.paid)} for ${n} in the same minute.`); track("buy_done");
    deal = { w, slot: t.slot, paid: q.price, owed, cheaper, n };
    $("buy-out").classList.remove("idle");
    big.textContent = owed > 0n ? `The contract owes you ${usd(owed)}.` : "Nobody got a better price than you this minute.";
    why.textContent = owed > 0n ? `You paid ${usd(q.price)}. ${cheaper.name} paid ${usd(cheaper.paid)} for the same ${n}, from the same dealer, in the same minute. Collect the difference and you end at ${usd(q.price - owed)}, the best price anyone got.` : `You paid ${usd(q.price)}, the best price of the minute.`;
    lastWallet = w; $("buy-after").hidden = false; $("buy-claim").hidden = owed === 0n;
    if (owed > 0n) { at = "claim"; step("claim", "now", "Press the button, then sign in your wallet."); $("buy-claim").focus(); }
  } catch (e) {
    step(at, "fail"); $("buy-out").classList.remove("idle");
    const no = e?.code === 4001 || e?.code === "ACTION_REJECTED" || /reject|denied|cancel/i.test(e?.message ?? "");
    big.textContent = no ? (at === "approve" || at === "fill" ? "You said no in your wallet, so nothing was bought." : "You said no in your wallet, so nothing happened.") : "That did not go through.";
    why.textContent = no ? "Press the button again whenever you like." : (e?.shortMessage ?? e?.message ?? "Your wallet did not answer.");
  } finally { buying = false; btn.removeAttribute("aria-busy"); btn.textContent = deal ? "Buy again" : "Buy with my wallet"; }
}
// A phone browser has no wallet inside it: offer to open this page in a wallet app's own browser instead.
const openIn = () => { const here = location.href.split("#")[0] + "#buy", bare = here.replace(/^https?:\/\//, ""); return [["MetaMask", `https://metamask.app.link/dapp/${bare}`], ["OKX Wallet", `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(here)}`], ["Coinbase Wallet", `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(here)}`]]; };
$("buy-go").addEventListener("click", () => pickWallet($("buy-wallets"), buyWith, () => {
  const phone = matchMedia("(pointer: coarse)").matches; $("buy-out").classList.remove("idle"); $("buy-big").textContent = "No wallet found in this browser.";
  $("buy-why").textContent = phone ? "On a phone, open this page inside your wallet app's browser. Pick yours:" : "Install a wallet such as MetaMask, OKX Wallet or Rabby, reload this page, and press the button again.";
  if (phone) { $("buy-wallets").replaceChildren(...openIn().map(([name, href]) => el("a", { className: "pill ghost", href, textContent: `Open in ${name}` }))); $("buy-wallets").hidden = false; }
}));
$("buy-watch").addEventListener("click", async () => {
  if (!lastWallet) return; const { base, usdg } = lastWallet.chain;
  const a = await lastWallet.watch(base, "NVDA", 18), b = await lastWallet.watch(usdg, "USDG", 6);
  $("buy-watch").textContent = a || b ? "Added to your wallet" : "Your wallet did not add them"; $("buy-watch").disabled = true;
});
call("/api/chain").then((c) => { $("foot-chain").textContent = `Contract on the Levelfill test chain (id ${c.chainId}): ${c.book}. Not audited.`; }).catch(() => {});
$("buy-claim").addEventListener("click", async () => {
  if (!deal) return; const btn = $("buy-claim"), { w, slot, paid, owed, cheaper, n } = deal; btn.setAttribute("aria-busy", "true"); btn.textContent = "Sign in your wallet…";
  try {
    const before = await w.usdg(), tx = await w.claim(slot), got = (await w.usdg()) - before;
    step("claim", "done", `${usd(got)} came back. Transaction ${txShort(tx)}.`); track("buy_claim"); $("buy-claim").hidden = true; deal = null;
    $("buy-big").textContent = `You paid ${usd(paid - got)} for ${n}, the same as ${cheaper.name}.`;
    $("buy-why").textContent = `${usd(paid)} left your wallet and ${usd(got)} came back, sent by the contract from the dealer's deposit. Nobody had to ask, compare or trust the dealer.`;
    $("buy-go").focus();
  } catch (e) {
    const no = e?.code === 4001 || /reject|denied|cancel/i.test(e?.message ?? "");
    step("claim", no ? "now" : "fail", no ? `You said no. The ${usd(owed)} stays yours: collect it whenever you like.` : (e?.shortMessage ?? e?.message));
  } finally { btn.removeAttribute("aria-busy"); btn.textContent = "Collect my refund"; }
});

/* ---- start ---- */
const visits = memory.get("visit", null); track(visits ? "return_visit" : "visit"); history();
try {
  const r = await call("/api/latest"); adopt(r); rung(); const q = new URLSearchParams(location.search), d = q.get("d")?.split(".").map(Number), shared = d?.length === N && d.every((v) => Number.isInteger(v) && v >= 0 && v <= K);
  if (visits) $("since").textContent = usd(visits.ref) === usd(r.ref) ? `Since your last visit, ${ago(visits.at / 1000)}, NVDA has held at ${usd(r.ref)}.` : `Since your last visit, ${ago(visits.at / 1000)}, NVDA went from ${usd(visits.ref)} to ${usd(r.ref)}.`; memory.set("visit", { at: Date.now(), ref: r.ref });
  const set = (ds, s, u) => { tubes.forEach((t, i) => { t.input.value = K - ds[i]; }); $("shares").value = s; $("unused").checked = u; };
  if (shared) { receipt(r); set(d, /^[1-5]$/.test(q.get("q")) ? q.get("q") : "1", q.get("u") === "1"); showAsked(); await raise(); await runNow(); }
  else { set(r.buyers.map((b) => b.depth), String(r.shares), r.unused); receipt(r); $("receipt-why").prepend("From an example minute. "); showAsked(); setStatus("Five buyers, five prices, all in the same minute. Drag any weight, or level them now."); raise(); }
} catch (e) { setStatus(e.message); $("h-receipt").textContent = "The test chain is not answering"; $("receipt-why").textContent = "Start it again and reload this page."; }
$("ca-copy").addEventListener("click", async (e) => { const b = e.currentTarget; try { await navigator.clipboard.writeText($("ca").textContent); b.textContent = "Address copied"; } catch { getSelection().selectAllChildren($("ca")); b.textContent = "Selected, press Ctrl+C"; } setTimeout(() => { b.textContent = "Copy address"; }, 2500); });

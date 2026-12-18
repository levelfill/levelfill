// The testnet page: buy with your own wallet on Robinhood Chain testnet, then watch the contract send the refund.
const $ = (id) => document.getElementById(id), E18 = 10n ** 18n;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const usd = (v) => "$" + (Number(v) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`, pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const clock = (s) => new Date(s * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const memory = { get(k, d) { try { return JSON.parse(localStorage.getItem("levelfill:" + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem("levelfill:" + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const track = (name) => void fetch("/api/event", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) }).catch(() => {});
async function call(path, body) {
  let r; try { r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}); } catch { throw new Error("No connection to Levelfill. Check that you are online, then try again."); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? "The testnet did not answer. Try again."); return j;
}
const providers = new Map(); addEventListener("eip6963:announceProvider", (e) => providers.set(e.detail.info.uuid, e.detail)); dispatchEvent(new Event("eip6963:requestProvider"));
const step = (name, state, note) => { const li = document.querySelector(`#tn-steps [data-step=${name}]`); li.dataset.state = state; li.querySelector("small")?.remove(); if (note) li.append(el("small", {}, ...[note].flat())); };
const say = (big, why) => { $("tn-out").classList.remove("idle"); $("tn-big").textContent = big; $("tn-why").replaceChildren(...[why].flat()); };
let info = null, buying = false;
const txLink = (h, text = short(h)) => el("a", { href: `${info.explorer}/tx/${h}`, textContent: text, target: "_blank", rel: "noopener" });

async function load() {
  try { info = await call("/api/testnet"); } catch { info = { ready: false, reason: "Levelfill did not answer. Reload in a minute." }; }
  $("tn-go").disabled = !info.ready || buying;
  $("tn-state").textContent = info.ready ? "Open: Robinhood Chain testnet (chain id 46630), real clock." : `Not open yet. ${info.reason ?? ""}`;
  if (info.book) $("tn-contract").replaceChildren("Contract: ", el("a", { href: `${info.explorer}/address/${info.book}`, textContent: info.book, target: "_blank", rel: "noopener" }), ". Dealer and second buyer are run by us; you can check every transaction on the explorer.");
  if (!info.ready) setTimeout(load, 15_000);
}

// refund: null when someone else claimed it for you (still paid to you) or when closing the minute kept failing
const paidText = (p) => (p.failed ? "the refund could not be sent; report it and we will look" : p.refund === null ? "refund sent to your wallet" : BigInt(p.refund) > 0n ? `${usd(p.refund)} refunded` : "you had the best price");
/** Purchases waiting to close, and refunds already sent, for the wallet this browser used last. */
async function mine(address) {
  if (!address || !info?.ready) return null;
  const s = await call("/api/testnet/status", { taker: address }).catch(() => null); if (!s) return null;
  const now = Date.now() / 1000, rows = [
    ...s.waiting.filter((w) => w.bought).map((w) => el("li", {}, `Minute ending ${clock((w.slot + 1) * 60)}: refund due around ${clock(w.refundAt)}`, el("small", { textContent: now < w.refundAt ? ` (in ${Math.max(1, Math.ceil((w.refundAt - now) / 60))} min)` : " (any moment now)" }))),
    ...s.paid.map((p) => el("li", {}, `Minute ending ${clock((p.slot + 1) * 60)}: `, el("b", { textContent: paidText(p) }), ...(p.tx ? [" · ", txLink(p.tx)] : []))),
  ];
  $("tn-mine-box").hidden = !rows.length; $("tn-mine").replaceChildren(...rows); return s;
}

function pickWallet(go) {
  const list = [...providers.values()], box = $("tn-wallets");
  if (list.length > 1) { box.replaceChildren(...list.map(({ info: w, provider }) => { const b = el("button", { type: "button", className: "pill ghost" }, el("img", { src: /^data:image\/(svg\+xml|png|webp);/.test(w.icon) ? w.icon : "", alt: "" }), w.name); b.addEventListener("click", () => { box.hidden = true; go(provider); }); return b; })); box.hidden = false; return; }
  const one = list[0]?.provider ?? window.ethereum; if (one) return go(one);
  const here = location.href.split("#")[0], bare = here.replace(/^https?:\/\//, ""), phone = matchMedia("(pointer: coarse)").matches;
  say("No wallet found in this browser.", phone ? "On a phone, open this page inside your wallet app's browser:" : "Install a wallet such as MetaMask, OKX Wallet or Rabby, reload this page, and press the button again.");
  if (phone) { box.replaceChildren(...[["MetaMask", `https://metamask.app.link/dapp/${bare}`], ["OKX Wallet", `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(here)}`]].map(([name, href]) => el("a", { className: "pill ghost", href, textContent: `Open in ${name}` }))); box.hidden = false; }
}

/** Waits for one purchase's refund while the page stays open, without holding the button; stops when it is paid,
 * when the server no longer lists the minute, or 15 minutes after it was due. */
async function watchRefund(address, t, price) {
  for (;;) {
    await pause(15_000);
    const s = await mine(address); if (!s) { if (Date.now() / 1000 > t.refundAt + 900) break; continue; }
    const paid = s.paid.find((p) => p.slot === t.slot);
    if (paid) {
      if (paid.failed || paid.refund === null) { step("refund", paid.failed ? "fail" : "done", paidText(paid)); return; }
      step("refund", "done", ["Sent: ", txLink(paid.tx, usd(paid.refund)), "."]);
      say(`The contract sent you ${usd(paid.refund)}.`, [`You paid ${usd(price)} and end at ${usd(price - BigInt(paid.refund))}, the best price anyone got that minute. `, txLink(paid.tx, "See the refund")]); return;
    }
    if (!s.waiting.some((x) => x.slot === t.slot) || Date.now() / 1000 > t.refundAt + 900) break;
  }
  step("refund", "fail", "Taking longer than it should. Check your wallet's USDG, or report it.");
}

async function buyWith(provider) {
  if (buying) return; buying = true;
  const btn = $("tn-go"), shares = Number($("tn-shares").value), size = BigInt(shares) * E18, n = `${shares} share${shares > 1 ? "s" : ""}`;
  btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.textContent = "Working…"; $("tn-steps").hidden = false; $("tn-out").classList.add("idle");
  document.querySelectorAll("#tn-steps li").forEach((li) => { delete li.dataset.state; li.querySelector("small")?.remove(); });
  let at = "chain", bought = false, ends = 0;
  try {
    step("chain", "now", "Check your wallet: it may ask to connect and to add Robinhood Chain testnet.");
    const { WalletTrade } = await import("/trade.js?v=1"), w = new WalletTrade(provider, info);
    await w.connect(); await w.useChain(); memory.set("tn", w.me); step("chain", "done", `Connected as ${short(w.me)}.`); track("tn_start");
    at = "fund"; step("fund", "now", "Sending test gas and USDG to your wallet, if it needs them.");
    const f = await call("/api/testnet/fund", { taker: w.me });
    step("fund", "done", f.gas || f.usdg ? ["Sent. ", ...(f.gas ? [txLink(f.gas, "Gas"), " "] : []), ...(f.usdg ? [txLink(f.usdg, "USDG")] : [])] : "Your wallet already had enough.");
    at = "approve"; step("approve", "now", "Sign in your wallet.");
    step("approve", "done", (await w.allow(5_000n * 1_000_000n)) ? "Allowed." : "Already allowed earlier.");
    at = "quote"; step("quote", "now", "Up to 40 seconds: the purchase needs most of a minute, so we start at the top of one. Another buyer, run by us, buys first.");
    const t = await call("/api/testnet/quote", { taker: w.me, shares }); ends = t.ends; const q = await w.check(t.quote, size), other = t.others[0], each = BigInt(other.paid) / BigInt(other.shares), perShare = q.price / BigInt(shares);
    step("quote", "done", [`${usd(perShare)} a share. Proof, price and signature check out on the chain. ${other.name} paid `, txLink(other.tx, `${usd(each)} a share`), " in the same minute."]);
    at = "fill"; step("fill", "now", `Sign in your wallet before ${clock(t.ends)}.`);
    const tx = await w.buy(q, () => {}); bought = true; track("tn_done");
    step("fill", "done", ["You paid ", txLink(tx, usd(q.price)), "."]);
    at = "refund"; step("refund", "now", `Due around ${clock(t.refundAt)}. You can close this page: the contract sends it to your wallet either way.`);
    say(each < perShare ? `The contract will send you about ${usd((perShare - each) * BigInt(shares))} around ${clock(t.refundAt)}.` : "You got the best price this minute.",
      [`You paid ${usd(perShare)} a share; ${other.name} paid ${usd(each)} a share from the same dealer, in the same minute. When the minute closes, everyone ends at the best price.`]);
    watchRefund(w.me, t, q.price);
  } catch (e) {
    step(at, "fail");
    const no = e?.code === 4001 || e?.code === "ACTION_REJECTED" || /reject|denied|cancel/i.test(e?.message ?? ""), late = /WrongSlot|minute turned/i.test(e?.message ?? "") || (at === "fill" && ends && Date.now() / 1000 >= ends);
    say(no ? (bought ? "You said no in your wallet." : "You said no in your wallet, so nothing was bought.") : late ? "The minute ended before the purchase landed." : "That did not go through.",
      no || late ? "Nothing was charged. Press the button again whenever you like." : (e?.shortMessage ?? e?.message ?? "Your wallet did not answer."));
  } finally { buying = false; btn.removeAttribute("aria-busy"); btn.disabled = !info?.ready; btn.textContent = "Buy with my wallet"; }
}

$("tn-go").addEventListener("click", () => pickWallet(buyWith));
await load(); mine(memory.get("tn", null));
setInterval(() => { if (!buying && !document.hidden) mine(memory.get("tn", null)); }, 30_000);

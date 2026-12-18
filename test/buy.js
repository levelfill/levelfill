async (page) => {
  // "Buy with my wallet", end to end on the test chain: a test wallet (src/fake-wallet.js, `npm run signer` first) signs real
  // transactions and sends them through /rpc. Runs: full purchase and refund at 1440 and 375, then saying no and retrying.
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", out = { errors: [] }, ctx = page.context().browser();
  const open = async (w, h, mode) => {
    const c = await ctx.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600 }), p = await c.newPage();
    p.on("pageerror", (e) => out.errors.push(`${w} PE: ${e.message}`)); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && out.errors.push(`${w}: ${m.text()}`));
    for (const [path, file] of [["__signer.js", ".build/fake-wallet.js"], ["__axe.js", "node_modules/axe-core/axe.min.js"]]) await p.route(`**/${path}`, (r) => r.fulfill({ path: `C:/Users/egi02/mfn-rfq/${file}`, contentType: "text/javascript" }));
    await p.goto(U); await p.addScriptTag({ url: "/__signer.js" }); await p.evaluate((mode) => window.testWallet({ chainId: 466390, mode }), mode);
    await p.locator("#buy").scrollIntoViewIfNeeded(); return { c, p };
  };
  const settled = (p) => p.waitForFunction(() => !document.querySelector("#buy-after").hidden || document.querySelector("#buy-steps [data-state=fail]") || document.querySelector("#buy-go").textContent === "Buy again", null, { timeout: 180000 });
  const read = (p) => p.evaluate(() => ({ steps: [...document.querySelectorAll("#buy-steps li")].map((l) => l.dataset.state ?? "-").join(" "), big: document.querySelector("#buy-big").textContent, why: document.querySelector("#buy-why").textContent.slice(0, 140) }));
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    const { c, p } = await open(w, h, "ok"), r = {}, t = Date.now();
    await p.selectOption("#buy-shares", w < 600 ? "2" : "1"); await p.click("#buy-go"); await settled(p); r.owed = await read(p); r.ms = Date.now() - t;
    await p.screenshot({ path: `${D}${w}-9-buy-owed.png` });
    await p.click("#buy-claim"); await p.waitForFunction(() => /done|fail/.test(document.querySelector("[data-step=claim]").dataset.state)); r.done = await read(p);
    r.claim = await p.textContent("[data-step=claim] small"); await p.screenshot({ path: `${D}${w}-10-buy-done.png` });
    r.over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.addScriptTag({ url: "/__axe.js" }); r.axe = await p.evaluate(async () => (await axe.run(document.querySelector("#buy"))).violations.map((v) => `${v.id}:${v.nodes.length} ${v.nodes[0].target}`));
    out[w] = r; await c.close();
  }
  { // says no to the purchase, then presses again
    const { c, p } = await open(1440, 900, "reject-fill"), r = {};
    await p.click("#buy-go"); await settled(p); r.no = await read(p);
    await p.evaluate(() => { window.__wallet.calls.length = 0; }); // the test wallet says yes from here on
    await p.click("#buy-go"); await settled(p); r.again = await read(p); out.retry = r; await c.close();
  }
  return out;
}

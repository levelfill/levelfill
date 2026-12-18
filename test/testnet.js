async (page) => {
  // /testnet end to end (Playwright, through browser_run_code). The test wallet (src/fake-wallet.js, `npm run signer` first)
  // signs real transactions straight to the testnet RPC. Runs: a purchase at 1440, saying no to the purchase at 375, axe.
  // The refund lands about 11 minutes later; `out.wallet` is the address to check with POST /api/testnet/status.
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", out = { errors: [] }, ctx = page.context().browser();
  const info = await (await fetch(U + "api/testnet")).json(); if (!info.ready) return { notReady: info.reason };
  const open = async (w, h, mode) => {
    const c = await ctx.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600, bypassCSP: true }), p = await c.newPage(); // the test wallet calls the RPC from the page
    p.on("pageerror", (e) => out.errors.push(`${w} PE: ${e.message}`)); p.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && out.errors.push(`${w}: ${m.text()}`));
    for (const [path, file] of [["__signer.js", ".build/fake-wallet.js"], ["__axe.js", "node_modules/axe-core/axe.min.js"]]) await p.route(`**/${path}`, (r) => r.fulfill({ path: `C:/Users/egi02/mfn-rfq/${file}`, contentType: "text/javascript" }));
    await p.goto(U + "testnet"); await p.waitForFunction(() => !document.querySelector("#tn-go").disabled, null, { timeout: 30000 });
    await p.addScriptTag({ url: "/__signer.js" }); const wallet = await p.evaluate(([mode, rpcUrl]) => window.testWallet({ chainId: 46630, mode, rpcUrl }), [mode, info.rpc]);
    return { c, p, wallet };
  };
  const settled = (p) => p.waitForFunction(() => document.querySelector("[data-step=refund]").dataset.state || document.querySelector("#tn-steps [data-state=fail]"), null, { timeout: 150000 });
  const read = (p) => p.evaluate(() => ({ steps: [...document.querySelectorAll("#tn-steps li")].map((l) => l.dataset.state ?? "-").join(" "), notes: [...document.querySelectorAll("#tn-steps small")].map((s) => s.textContent.slice(0, 110)), big: document.querySelector("#tn-big").textContent, why: document.querySelector("#tn-why").textContent.slice(0, 160) }));
  {
    const { c, p, wallet } = await open(1440, 900, "ok"), t = Date.now(); out.wallet = wallet;
    await p.click("#tn-go"); await settled(p); out.buy = { ...(await read(p)), ms: Date.now() - t };
    out.btn = await p.evaluate(() => ({ text: document.querySelector("#tn-go").textContent, disabled: document.querySelector("#tn-go").disabled })); // free again right after the purchase
    await p.waitForTimeout(17000); out.afterPoll = (await read(p)).big; out.list = await p.evaluate(() => [...document.querySelectorAll("#tn-mine li")].map((l) => l.textContent.slice(0, 90))); // the page checks for the refund 15 s after the purchase
    await p.screenshot({ path: `${D}1440-16-testnet.png` });
    await p.addScriptTag({ url: "/__axe.js" }); out.axe1440 = await p.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] })).violations.map((v) => `${v.id}: ${v.nodes.length} ${v.nodes[0]?.target}`));
    await c.close();
  }
  {
    const { c, p } = await open(375, 812, "reject-fill");
    await p.click("#tn-go"); await settled(p); out.no = await read(p); await p.waitForTimeout(16000); out.noList = await p.evaluate(() => [...document.querySelectorAll("#tn-mine li")].length); // a purchase said no to is not listed out.over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.screenshot({ path: `${D}375-16-testnet-no.png`, fullPage: true });
    await p.addScriptTag({ url: "/__axe.js" }); out.axe375 = await p.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] })).violations.map((v) => `${v.id}: ${v.nodes.length} ${v.nodes[0]?.target}`));
    await c.close();
  }
  return out;
}

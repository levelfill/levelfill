async (page) => {
  // "Did you pay more than the person next to you?": paste, bad input, a wallet with trades, no wallet extension, return visit, forget.
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", RICH = "0xe3467e50a367bf760b5b9a3381556dbdb901af4b", out = { errors: [] }, ctx = page.context().browser();
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    const c = await ctx.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600 }), p = await c.newPage(), r = {};
    p.on("pageerror", (e) => out.errors.push(`${w} PE: ${e.message}`)); p.on("console", (m) => m.type() === "error" && out.errors.push(`${w}: ${m.text()}`));
    await p.goto(U); await p.locator("#yours").scrollIntoViewIfNeeded(); await p.waitForTimeout(600);
    await p.screenshot({ path: `${D}${w}-7-wallet-empty.png` });
    await p.fill("#addr", "0x123"); await p.click("#check"); r.bad = await p.textContent("#w-big"); r.badInvalid = await p.getAttribute("#addr", "aria-invalid");
    await p.click("#connect"); r.noWallet = await p.textContent("#w-big");
    await p.fill("#addr", RICH); await p.click("#check");
    await p.waitForFunction(() => { const t = document.querySelector("#w-big").textContent; return t && !document.querySelector("#w-big").classList.contains("wait") && !/^Checking/.test(t); }, null, { timeout: 30000 });
    r.big = await p.textContent("#w-big"); r.why = (await p.textContent("#w-why")).slice(0, 160); r.rows = await p.locator("#w-rows tr").count(); r.tableShown = !(await p.locator("#w-table").isHidden());
    r.over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.locator("#w-out").scrollIntoViewIfNeeded(); await p.waitForTimeout(500 + r.rows * 40); await p.screenshot({ path: `${D}${w}-8-wallet-result.png` });
    await p.reload(); await p.waitForFunction(() => document.querySelector("#w-big").textContent.length > 0 && !document.querySelector("#w-big").classList.contains("wait"), null, { timeout: 30000 });
    r.returnAddr = await p.inputValue("#addr"); r.returnBig = (await p.textContent("#w-big")).slice(0, 100);
    await p.click("#forget"); r.forgot = (await p.inputValue("#addr")) === "" && (await p.evaluate(() => localStorage.getItem("levelfill:wallet"))) === null;
    await p.route("**/__axe.js", (route) => route.fulfill({ path: "C:/Users/egi02/mfn-rfq/node_modules/axe-core/axe.min.js", contentType: "text/javascript" })); await p.addScriptTag({ url: "/__axe.js" }); // the page's CSP allows same-origin scripts only
    r.axe = await p.evaluate(async () => (await axe.run(document.querySelector("#yours"))).violations.map((v) => `${v.id}:${v.nodes.length}`));
    out[w] = r; await c.close();
  }
  return out;
}

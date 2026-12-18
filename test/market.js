// Playwright (run through browser_run_code): the /market page at 1440, 1280 and 375. Needs `npm run local`.
// Loads the live table, filters it, picks a token from a row, checks a real last price, tries empty input, runs axe.
async (page) => {
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", out = { errors: [] }, ctx = page.context().browser();
  for (const [w, h] of [[1440, 900], [1280, 680], [375, 812]]) {
    const c = await ctx.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(), r = {};
    p.on("console", (m) => m.type() === "error" && out.errors.push(`${w}: ${m.text()}`)); p.on("pageerror", (e) => out.errors.push(`${w} PE: ${e.message}`));
    await p.route("**/__axe.js", (x) => x.fulfill({ path: "C:/Users/egi02/mfn-rfq/node_modules/axe-core/axe.min.js", contentType: "text/javascript" }));
    await p.goto(U); r.navFits = await p.evaluate(() => { const n = document.querySelector("nav"); return getComputedStyle(n).display === "none" || n.scrollWidth <= n.clientWidth + 1; }); r.navLink = await p.locator('nav a[href="/market"]').count();
    await p.goto(U + "market"); await p.waitForFunction(() => document.querySelectorAll("#m-rows tr th").length > 5, null, { timeout: 20000 });
    r.rows = await p.locator("#m-rows tr").count(); r.when = await p.locator("#m-when").textContent(); r.first = await p.locator("#m-rows tr th").first().textContent();
    await p.click("#pc-go"); r.noToken = await p.locator("#pc-big").textContent();
    await p.fill("#m-find", "nvda"); r.filtered = await p.locator("#m-rows tr").count(); r.filteredName = await p.locator("#m-rows tr th").first().textContent().catch(() => "");
    await p.fill("#m-find", "zzzz"); r.none = await p.locator("#m-rows td").first().textContent(); await p.fill("#m-find", "");
    await p.locator("#m-rows button").first().click(); r.picked = await p.locator("#pc-token option:checked").textContent(); r.focus = await p.evaluate(() => document.activeElement.id);
    await p.click("#pc-go"); r.noPrice = await p.locator("#pc-big").textContent();
    const last = await p.evaluate(async () => (await (await fetch("/api/market")).json()).rows[0].lastBuy.price.toFixed(2));
    await p.fill("#pc-price", last); await p.click("#pc-go"); await p.waitForFunction(() => /line|more than|better|Nobody/.test(document.querySelector("#pc-big").textContent), null, { timeout: 15000 });
    r.verdict = await p.locator("#pc-big").textContent(); r.why = (await p.locator("#pc-why").textContent()).slice(0, 160);
    r.over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.screenshot({ path: `${D}${w}-15-market.png`, fullPage: w === 375 });
    await p.addScriptTag({ url: U + "__axe.js" });
    r.axe = await p.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] })).violations.map((v) => `${v.id}: ${v.nodes.length} ${v.nodes[0]?.target}`));
    out[w] = r; await c.close();
  }
  return out;
}

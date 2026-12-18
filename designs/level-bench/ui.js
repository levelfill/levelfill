async (page) => {
  const out = {}, errors = [], D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", ctx = page.context().browser();
  const watch = (p, tag) => { p.on("console", (m) => m.type() === "error" && errors.push(`${tag}: ${m.text()}`)); p.on("pageerror", (e) => errors.push(`${tag} PE: ${e.message}`)); };
  const job = async (w, h, opts = {}) => {
    const c = await ctx.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600, permissions: ["clipboard-read", "clipboard-write"], ...opts }), p = await c.newPage(), r = {}, tag = `${w}${opts.reducedMotion ? "r" : ""}`; watch(p, tag);
    await p.addInitScript(() => { window.__cls = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: "layout-shift", buffered: true }); new PerformanceObserver((l) => { window.__lcp = l.getEntries().at(-1).startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); });
    await p.goto(U); await p.waitForFunction(() => document.querySelector("#status").textContent.includes("level them now"), null, { timeout: 8000 }); await p.waitForTimeout(1500);
    r.fold = await p.evaluate(() => ({ bench: Math.round(document.querySelector("#glass").getBoundingClientRect().height), controls: Math.round(document.querySelector(".controls").getBoundingClientRect().bottom), vh: innerHeight }));
    await p.screenshot({ path: `${D}${tag}-1-first.png` });
    // keyboard: move your own price, then run
    await p.locator(".tube input").first().focus(); for (let i = 0; i < 5; i++) await p.keyboard.press("ArrowUp"); r.kbd = (await p.textContent("#status")).slice(0, 60);
    const t = Date.now(); await p.click("#run"); await p.waitForFunction(() => /^[^.]*(paid \$|walked away from|asked the same)/.test(document.querySelector("#status").textContent), null, { timeout: 8000 }); r.runMs = Date.now() - t; await p.waitForTimeout(1300); r.h2 = await p.textContent("#h-receipt"); r.rows = await p.locator("#rows tr").count(); r.checked = (await p.locator("#proof li").first().textContent()).slice(-60);
    // all equal, and walking away
    for (let i = 0; i < 5; i++) await p.locator(".tube input").nth(i).fill("30"); await p.click("#run"); await p.waitForFunction(() => /nothing to give back/.test(document.querySelector("#status").textContent)); r.equal = "ok";
    await p.locator(".tube input").nth(0).fill("0"); await p.check("#unused"); await p.selectOption("#shares", "5"); await p.click("#run"); await p.waitForFunction(() => /You were offered.*your software showed/.test(document.querySelector("#receipt-why").textContent), null, { timeout: 8000 }); await p.waitForTimeout(1400); r.away = await p.textContent("#receipt-why"); await p.screenshot({ path: `${D}${tag}-2-away.png` });
    await p.click("#share"); const link = await p.evaluate(() => navigator.clipboard.readText().catch(() => "")); r.link = link; r.history = await p.locator("#history li").count();
    // double click must not start two runs
    await p.evaluate(() => { document.querySelector("#run").click(); document.querySelector("#run").click(); }); await p.waitForTimeout(3000); r.afterDouble = await p.locator("#history li").count();
    await p.locator("#down").click(); await p.waitForTimeout(700); r.down = await p.textContent("#ladder-out"); await p.locator("#up").click(); await p.waitForTimeout(2000); r.up = await p.textContent("#ladder-out"); await p.locator("#ladder").screenshot({ path: `${D}${tag}-3-ladder.png` });
    for (const b of await p.locator("#tricks button").all()) await b.click(); await p.waitForFunction(() => [...document.querySelectorAll(".verdict")].every((v) => !v.classList.contains("wait"))); r.tricks = await p.locator(".verdict").allTextContents(); await p.locator("#cheat").screenshot({ path: `${D}${tag}-4-cheat.png` });
    await p.locator("#dots").scrollIntoViewIfNeeded(); const b = await p.locator("#dots").boundingBox(); await p.mouse.move(b.x + b.width * 0.52, b.y + b.height - 46); r.tip = await p.textContent("#dot-tip"); await p.locator("#order").fill("5"); r.calc = await p.textContent("#calc-out"); await p.locator("#data").screenshot({ path: `${D}${tag}-5-data.png` });
    await p.locator("#receipt").scrollIntoViewIfNeeded(); await p.waitForTimeout(400); await p.evaluate(() => scrollTo(0, document.querySelector("#receipt").offsetTop - 300)); await p.waitForTimeout(500); await p.screenshot({ path: `${D}${tag}-6-receipt.png` });
    const small = await p.evaluate(() => [...document.querySelectorAll("button, nav a, summary, select, .line-btn, label")].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 40).map((e) => e.textContent.trim().slice(0, 20))); r.small = small;
    r.over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); r.cls = await p.evaluate(() => +window.__cls.toFixed(4)); r.lcp = await p.evaluate(() => Math.round(window.__lcp));
    const axe = await (await fetchAxe())(p); r.axe = axe; if (link) { await p.goto(link); await p.waitForFunction(() => document.querySelector("#receipt-why").textContent.length > 10); await p.waitForTimeout(800); r.sharedRun = await p.evaluate(() => [document.querySelector(".tube input").value, document.querySelector("#shares").value, document.querySelector("#unused").checked].join()); r.since = await p.textContent("#since"); }
    await c.close(); out[tag] = r;
  };
  const fetchAxe = async () => async (p) => { await p.route("**/__axe.js", (route) => route.fulfill({ path: "C:/Users/egi02/mfn-rfq/node_modules/axe-core/axe.min.js", contentType: "text/javascript" })); await p.addScriptTag({ url: "/__axe.js" }); return p.evaluate(async () => (await axe.run()).violations.map((v) => `${v.impact} ${v.id} x${v.nodes.length} ${v.nodes[0].target} ${v.nodes[0].failureSummary?.slice(0, 160)}`)); };
  await Promise.all([job(1440, 900), job(375, 812), job(1280, 680, { reducedMotion: "reduce" })]);
  return { errors, ...out };
}

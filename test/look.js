async (page) => { // look
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", b = page.context().browser(), out = {};
  const job = async (w, h) => {
    const errors = [], c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600 }), p = await c.newPage(); p.on("console", (m) => /error|warn|info/.test(m.type()) && errors.push(m.text().slice(0, 300))); p.on("pageerror", (e) => errors.push("PE " + e.message));
    await p.goto("http://localhost:3490/"); await p.waitForTimeout(4500); await p.screenshot({ path: `${D}n${w}-1.png` });
    await p.click("#run"); await p.waitForTimeout(3500); await p.screenshot({ path: `${D}n${w}-2.png` });
    const shot = async (sel, n, off = 0) => { await p.evaluate(([s, o]) => scrollTo({ top: document.querySelector(s).getBoundingClientRect().top + scrollY + o, behavior: "instant" }), [sel, off]); await p.waitForTimeout(1900); await p.screenshot({ path: `${D}n${w}-${n}.png` }); };
    await shot("#receipt", 3, w < 900 ? 0 : 140); await shot("#ladder", 4, w < 900 ? 0 : 80); await shot("#cheat", 5); await p.locator("#tricks button").nth(0).click(); await p.waitForTimeout(500); await p.screenshot({ path: `${D}n${w}-5b.png` }); await shot("#data", 6); await shot("#limits", 7); await shot(".foot", 8);
    out[w] = { errors, gl: await p.evaluate(() => document.documentElement.className), over: await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), fps: await p.evaluate(() => { scrollTo(0, 0); return new Promise((r) => { let n = 0; const t0 = performance.now(), f = (t) => { n++; t - t0 < 1500 ? requestAnimationFrame(f) : r(Math.round(n / 1.5)); }; requestAnimationFrame(f); }); }) }; await c.close();
  };
  await Promise.all([job(1440, 900), job(375, 812), job(376, 667)]); return out;
}

async (page) => { // one page at a time, or the pages slow each other down
  const out = {}; for (const [w, h] of [[1440, 900], [375, 812]]) { const c = await page.context().browser().newContext({ viewport: { width: w, height: h } }), p = await c.newPage(); await p.goto("http://localhost:3490/"); await p.waitForTimeout(6500);
    for (const s of ["#main", "#receipt", "#ladder", "#cheat", "#data"]) { await p.evaluate((s) => document.querySelector(s).scrollIntoView({ behavior: "instant" }), s); await p.waitForTimeout(600); out[w + s] = await p.evaluate(() => new Promise((r) => { const d = []; let a = performance.now(); const t0 = a, f = (t) => { d.push(t - a); a = t; t - t0 < 2000 ? requestAnimationFrame(f) : (d.sort((x, y) => x - y), r(`${Math.round(1000 / d[d.length >> 1])} fps, p95 ${d[Math.floor(d.length * 0.95)].toFixed(0)}ms`)); }; requestAnimationFrame(f); })); } await c.close(); }
  return out;
}

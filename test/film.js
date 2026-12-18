async (page) => {
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", b = page.context().browser(), out = {};
  const film = async () => {
    const c = await b.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: D + "video", size: { width: 1280, height: 720 } } }), p = await c.newPage(); await p.goto(U); await p.waitForTimeout(4000); await p.click("#run"); await p.waitForTimeout(3200);
    const H = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight); for (let y = 0; y < H; y += 60) { await p.mouse.wheel(0, 60); await p.waitForTimeout(16); } await p.waitForTimeout(1200); const v = p.video(); await c.close(); await v.saveAs(D + "levelfill-tour.webm"); out.video = "ok";
  };
  const bare = async () => {
    const errs = [], c = await b.newContext({ viewport: { width: 1280, height: 800 } }), p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message)); await p.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a); }; });
    await p.goto(U); await p.waitForTimeout(2500); await p.click("#run"); await p.waitForTimeout(3000); out.noWebgl = { cls: await p.evaluate(() => document.documentElement.className), status: await p.textContent("#status"), errs }; await p.screenshot({ path: D + "nogl.png" }); await p.goto(U + "nope"); await p.screenshot({ path: D + "404.png" }); await c.close();
  };
  const share = async () => {
    const c = await b.newContext({ viewport: { width: 1200, height: 630 } }), p = await c.newPage(); await p.goto(U); await p.addStyleTag({ content: "html{scrollbar-width:none;overflow:hidden}.top nav,.top .pill,.controls,.act{display:none!important}" }); await p.waitForTimeout(3000); await p.evaluate(() => document.querySelector("#run").click()); await p.waitForTimeout(4000); await p.screenshot({ path: "C:/Users/egi02/mfn-rfq/public/share.png" }); await c.close(); out.share = "ok";
  };
  // real contrast: text hidden, brightest 5% of the pixels behind it
  const contrast = async (w, h) => {
    const c = await b.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(); await p.goto(U); await p.waitForTimeout(3800); const r = {};
    for (const s of [".pitch > p", ".act .fine", ".controls .status", ".check span", ".tube:nth-child(2) .who", ".tube:nth-child(4) .price", "#h-ladder", ".ladder .lede", ".cheat .lede", "#data-text", ".faq summary >> nth=3", ".faq details[open] p", ".foot .fine"]) {
      const l = p.locator(s).first(); await l.scrollIntoViewIfNeeded(); await p.waitForTimeout(900); const box = await l.boundingBox(), color = await l.evaluate((e) => { const c = getComputedStyle(e).color; e.style.visibility = "hidden"; return c; }); await p.waitForTimeout(60);
      const png = (await p.screenshot({ clip: box })).toString("base64"); await l.evaluate((e) => { e.style.visibility = ""; });
      r[s] = await p.evaluate(async ([png, color]) => { const i = new Image(); i.src = "data:image/png;base64," + png; await i.decode(); const k = document.createElement("canvas"); k.width = i.width; k.height = i.height; const g = k.getContext("2d"); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, k.width, k.height).data, lum = (a, b, c) => { const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(a) + 0.7152 * f(b) + 0.0722 * f(c); }, L = []; for (let j = 0; j < d.length; j += 4) L.push(lum(d[j], d[j + 1], d[j + 2])); L.sort((a, b) => a - b); const t = lum(...color.match(/[\d.]+/g).slice(0, 3).map(Number)); return +((t + 0.05) / (L[Math.floor(L.length * 0.95)] + 0.05)).toFixed(1); }, [png, color]).catch((e) => e.message.slice(0, 80));
    }
    out["contrast" + w] = r; await c.close();
  };
  await film(); await Promise.all([bare(), share(), contrast(1440, 900), contrast(375, 812)]); return out;
}

// Playwright (run through browser_run_code): the /how page, the nav fit, and the wallet deep link + share row.
// Needs `npm run local`. The deep-linked wallet is a real Arcus trader taken from /api/gaps, so the check has rows.
async (page) => {
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", out = { errors: [] }, ctx = page.context().browser();
  const W = "0xe3467e50a367bf760b5b9a3381556dbdb901af4b"; // the trader test/wallet.js uses
  for (const [w, h] of [[1440, 900], [1280, 680], [375, 812]]) {
    const c = await ctx.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(), r = {};
    p.on("console", (m) => m.type() === "error" && out.errors.push(`${w}: ${m.text()}`)); p.on("pageerror", (e) => out.errors.push(`${w} PE: ${e.message}`));
    await p.route("**/__axe.js", (x) => x.fulfill({ path: "C:/Users/egi02/mfn-rfq/node_modules/axe-core/axe.min.js", contentType: "text/javascript" }));
    const axe = async () => { await p.addScriptTag({ url: U + "__axe.js" }); return p.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] })).violations.map((v) => `${v.id}: ${v.nodes.length}`)); };
    await p.goto(U + "how"); r.h1 = await p.locator("h1").textContent(); r.ld = await p.evaluate(() => JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent).mainEntity.length);
    r.over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); r.axeHow = await axe();
    await p.screenshot({ path: `${D}${w}-13-how.png`, fullPage: w === 375 });
    await p.goto(`${U}#w=${W}`); await p.waitForFunction(() => !document.querySelector("#w-share").hidden, null, { timeout: 30000 });
    r.big = await p.locator("#w-big").textContent(); r.addr = await p.inputValue("#addr");
    const x = new URL(await p.getAttribute("#w-x", "href")); r.xText = x.searchParams.get("text"); r.xUrl = x.searchParams.get("url"); r.xNoAddr = !r.xText.toLowerCase().includes(W.slice(2, 10));
    await c.grantPermissions(["clipboard-read", "clipboard-write"]); await p.click("#w-copy"); await p.waitForFunction(() => document.querySelector("#w-copy").textContent !== "Copy a link to this check", null, { timeout: 5000 }).catch(() => {}); r.copied = await p.locator("#w-copy").textContent();
    r.clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => "no clipboard");
    const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }), p.click("#w-csv")]);
    let csv = ""; for await (const chunk of await dl.createReadStream()) csv += chunk.toString("utf8"); r.csvName = dl.suggestedFilename(); r.csvLines = csv.split("\n").length; r.csvHead = csv.split("\n")[0]; r.csvBtn = await p.locator("#w-csv").textContent();
    r.navFits = await p.evaluate(() => { const n = document.querySelector("nav"); return !n || getComputedStyle(n).display === "none" || n.scrollWidth <= n.clientWidth + 1; });
    r.heroFine = await p.locator(".act .fine").textContent();
    await p.locator("#yours").screenshot({ path: `${D}${w}-14-wallet-share.png` });
    r.axeHome = await axe(); out[w] = r; await c.close();
  }
  return out;
}

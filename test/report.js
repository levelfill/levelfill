// Playwright (run through browser_run_code): the /report page at 1440 and 375. Needs `npm run local`.
// Sends one short report (refused), one good report, checks the footer link and security.txt, and runs axe.
async (page) => {
  const D = "C:/Users/egi02/mfn-rfq/screenshots/", U = "http://localhost:3490/", out = { errors: [] }, ctx = page.context().browser();
  for (const [w, h] of [[1440, 900], [375, 812]]) {
    const c = await ctx.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(), r = {};
    p.on("console", (m) => m.type() === "error" && out.errors.push(`${w}: ${m.text()}`)); p.on("pageerror", (e) => out.errors.push(`${w} PE: ${e.message}`));
    await p.route("**/__axe.js", (x) => x.fulfill({ path: "C:/Users/egi02/mfn-rfq/node_modules/axe-core/axe.min.js", contentType: "text/javascript" }));
    await p.goto(U); r.footLink = await p.locator('a[href="/report"]').count();
    await p.goto(U + "report"); r.h1 = await p.locator("h1").textContent();
    await p.fill("#r-what", "too short"); await p.click("#r-send");
    r.short = await p.locator("#r-said").textContent(); r.invalid = await p.getAttribute("#r-what", "aria-invalid"); r.focused = await p.evaluate(() => document.activeElement.id);
    await p.fill("#r-what", `Test report from the ${w}px check: the page works and this line is long enough.`); await p.fill("#r-where", "report page");
    await p.screenshot({ path: `${D}${w}-11-report-filled.png`, fullPage: true });
    await p.click("#r-send"); await p.waitForFunction(() => /Thank you|arrive|reports/.test(document.querySelector("#r-said").textContent), null, { timeout: 15000 });
    r.sent = await p.locator("#r-said").textContent(); r.cleared = (await p.inputValue("#r-what")) === "" && (await p.getAttribute("#r-what", "aria-invalid")) === null;
    r.over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.screenshot({ path: `${D}${w}-12-report-sent.png` });
    await p.addScriptTag({ url: U + "__axe.js" });
    r.axe = await p.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "best-practice"] })).violations.map((v) => `${v.id}: ${v.nodes.length}`));
    if (w === 1440) { const t = await p.request.get(U + ".well-known/security.txt"); r.securityTxt = (await t.text()).split("\n")[0]; }
    out[w] = r; await c.close();
  }
  return out;
}

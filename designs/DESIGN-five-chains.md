# Levelfill: "Five Chains"
One idea: every quote is a link in a hash chain, so every buyer's price hangs on a real chain. Lower weight = cheaper price. The contract lets all five weights down to the lowest one.

**First 5 seconds.** 0s: five iron chains drop from the dark to five different heights. 1s: the lowest carries a warm light and "best price". Then the visitor drags a weight or presses "Level the prices": all weights sink to one line, the silk behind them calms, and each buyer sees the money that came back.

| Token | Value |
|---|---|
| Void / text / soft | #05070d / #eef1f7 / #b3bccd |
| Gold (only accent) | #f1dcb0 |
| Glass | dark gradient, 16px blur, 1px white at 12%, radius 26px (20px on phones) |
| Display / body | Imbue (OFL) / Schibsted Grotesk (OFL), self-hosted |
| Motion | 140ms press, 260ms state, springs for iron; everything off under prefers-reduced-motion |

**Where the idea returns:** receipt = the five chains, level, with the price behind them; the chain section = one link in close-up, earlier links light up one by one; five cheats = you pull a chain and it springs back; sliders and FAQ marks = the plumb weight.

**Build:** `src/scene.js` (three.js) -> `npm run scene` -> `public/scene.js`. The page works without WebGL. The slider geometry in `app.js` (`measure`) must match `stage()` in `scene.js`.
**Rules:** gold means the best price or the contract's answer, nothing else. No stamps, eyebrows, stat rows, scroll reveals, marquees, loader, custom cursor. Every number comes from the contract, the Chainlink feed or the measured Arcus data.
**References:** mood from aureole.lumette.ai, as the user asked (dark sky, tall serif, glass cards, scenes that change on scroll). No code, text, font or picture was taken from it. Previous design: `designs/level-bench/`.

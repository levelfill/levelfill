# Levelfill: "Waterline"
One idea: five graduated glass cylinders, one per buyer. The liquid stands as high as the price that buyer paid. One red line marks the best price of the minute; when the minute closes every liquid settles to that line, and what was above it is the refund. Lower liquid = cheaper price.

**First 5 seconds.** 0s: five glasses rise into a pale, misty room, each filled to a different height. 1s: one red line runs across all five at the lowest level, and the lowest glass says "best price". Then the visitor drags a level or presses "Level the prices" and watches the water settle.

| Token | Value |
|---|---|
| Paper / card | #eef2f1 (mist, with a white glow top right) / #fbfcfc |
| Ink / soft text | #0e1a1d (15.7:1 on paper) / #4b5a5e (6.4:1) |
| Teal ink (refunds, links, focus) | #0b6b75 (5.5:1) |
| Red (the level line and best marker only) | #c22d24 text, #d6342c line |
| Water (decoration only, never text) | #2aa3b0 |
| Display / body | Host Grotesk (OFL), 700, sentence case, tracking -0.045em / 400-600. Self-hosted, one file |
| Cards | paper card, 1px ink line at 12%, soft long shadow, radius 18px. No blur, no glass effect |
| Buttons | ink pill with paper text; ghost = ink border. Hover: teal |
| Nav | plain text links, a red underline grows on hover or for the current section. Solid paper header with one hairline |
| Motion | 140ms press, 260ms state, springs for the liquid, slosh when shaken; everything off under prefers-reduced-motion |

**Where the idea returns:** receipt = five glasses levelled at the line, the final price in very faint type behind them; the chain section = one glass in close-up, the revealed prices as a red band; "Try to cheat" = the glass shakes and the level holds; the gap chart uses water dots and a red marker; logo = the "Settle" mark below.

**Logo "Settle":** five bars cut by one line. Below the line all five are equal; the pieces above are the refunds. The middle bar (the best price) has nothing above it. Files: `logos/levelfill/mark-settle.svg`, icons in `public/icon*.png`, `public/favicon.ico`, X avatar `logos/levelfill/avatar-1080.png` and `avatar-400.png`. In the header the cut line is red.

**Build:** `src/scene.js` (three.js, class `Vessels`, same calls as the old chains) -> `npm run scene` -> `public/scene.js`. Glass and water are drawn with small custom shaders (Fresnel edges + two softbox highlights), not real refraction: cheaper and reads better on a light page. The page works without WebGL (CSS glass and water). The slider geometry in `app.js` (`measure`) must match `stage()` in the scene.

**Rules:** red means the level (best price) and nothing else. Teal ink means money coming back or a link. No stamps, eyebrows, stat rows, scroll reveals, marquees, glow, glass blur, loader or custom cursor.
**References:** the light, foggy, one-scene heroes on vividsites.app (mood only) and a Gemini concept sketch chosen by the user (`designs/concepts-2026-12-20/A-waterline.png`). No code, text or pictures copied. Old dark design kept in `designs/DESIGN-five-chains.md`.

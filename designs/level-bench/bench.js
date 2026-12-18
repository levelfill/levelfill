// Five glass tubes on one pipe. The height of the liquid is the price a buyer pays, so one lower price drains them all.
// The sliders laid over the tubes are the real controls; this file only draws.
const INK = "#14251b", WINE = "#86194a", WINE_TOP = "#a83766", WINE_DEEP = "#5f0f33";
const TOP = 72, FOOT = 112, THUMB = 44; // must match .tube input in style.css
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const still = matchMedia("(prefers-reduced-motion: reduce)");

export class Bench {
  constructor(canvas, columns) {
    this.canvas = canvas; this.c = canvas.getContext("2d"); this.columns = columns; this.line = null; this.handles = false; this.mouse = null; this.visible = true; this.last = 0;
    this.tubes = columns.map(() => ({ depth: 10, fill: 0, cup: 0, toDepth: 10, toFill: 0, toCup: 0, speed: 0, slosh: 0, ghost: false }));
    new ResizeObserver(() => this.resize()).observe(canvas);
    new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.wake(); }).observe(canvas);
    canvas.parentElement.addEventListener("pointermove", (e) => { const r = canvas.getBoundingClientRect(); this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top, v: Math.abs(e.movementX ?? 0) }; this.stir(); });
    document.addEventListener("visibilitychange", () => this.wake()); still.addEventListener("change", () => this.wake());
    this.resize();
  }
  resize() {
    const r = this.canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); if (!r.width) return;
    this.w = r.width; this.h = r.height; this.canvas.width = Math.round(r.width * d); this.canvas.height = Math.round(r.height * d); this.c.setTransform(d, 0, 0, d, 0, 0);
    this.xs = this.columns.map((el) => { const b = el.getBoundingClientRect(); return b.left - r.left + b.width / 2; });
    this.tw = clamp(this.w * 0.08, 48, 110); this.draw(0);
  }
  /** Same place as the middle of the slider's thumb. */
  y(depth) { const a = TOP + THUMB / 2, b = this.h - FOOT - THUMB / 2; return a + ((b - a) * depth) / 64; }
  stir() { const m = this.mouse; this.tubes.forEach((t, i) => { if (Math.abs(m.x - this.xs[i]) < this.tw * 0.7) t.slosh = clamp(t.slosh + m.v * 0.12, 0, 7); }); this.wake(); }
  set(i, to, jump) { const t = this.tubes[i]; Object.assign(t, to); if (jump || still.matches) { t.depth = t.toDepth; t.fill = t.toFill; t.cup = t.toCup; } this.wake(); }
  wake() { if (!this.visible || document.hidden) return; if (still.matches) return void requestAnimationFrame(() => this.draw(0)); if (!this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame((n) => this.frame(n)); } }
  frame(now) {
    if (!this.visible || document.hidden || still.matches) { this.running = false; return; }
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    for (const t of this.tubes) {
      const ease = (k) => 1 - Math.exp(-dt * k), before = t.depth + (1 - t.fill) * 64;
      t.depth += (t.toDepth - t.depth) * ease(t.draining ? 3.2 : 16); t.fill += (t.toFill - t.fill) * ease(7); t.cup += (t.toCup - t.cup) * ease(3.2);
      t.speed = (t.depth + (1 - t.fill) * 64 - before) / Math.max(dt, 0.001); t.slosh = clamp(t.slosh * Math.exp(-dt * 1.6) + Math.abs(t.speed) * dt * 0.35, 0.5, 8);
    }
    this.draw(now / 1000); requestAnimationFrame((n) => this.frame(n));
  }

  draw(time) {
    const { c, w, h, tw } = this; if (!w) return; c.clearRect(0, 0, w, h);
    const bottom = h - FOOT, r = Math.min(tw * 0.3, 22), pipe = bottom + 5, ph = 13, x0 = this.xs[0], x4 = this.xs.at(-1);
    // the pipe that joins them
    c.fillStyle = WINE; c.beginPath(); c.roundRect(x0, pipe, x4 - x0, ph, 6); c.fill();
    c.strokeStyle = INK; c.lineWidth = 2; c.beginPath(); c.roundRect(x0 - 5, pipe - 2, x4 - x0 + 10, ph + 4, 8); c.stroke();
    const flow = this.tubes.reduce((a, t) => a + Math.max(0, t.draining ? t.speed : 0), 0);
    if (flow > 1) { c.strokeStyle = "#ffffff66"; c.lineWidth = 2; c.setLineDash([16, 22]); c.lineDashOffset = -time * 90; c.beginPath(); c.moveTo(x0 + 8, pipe + ph / 2); c.lineTo(x4 - 8, pipe + ph / 2); c.stroke(); c.setLineDash([]); }

    if (this.line !== null) { // where everybody will end up
      const y = this.y(this.line); c.strokeStyle = INK; c.lineWidth = 1.5; c.setLineDash([2, 7]); c.lineCap = "round"; c.beginPath(); c.moveTo(Math.max(12, x0 - tw * 1.15), y); c.lineTo(Math.min(w - 12, x4 + tw * 1.15), y); c.stroke(); c.setLineDash([]); c.lineCap = "butt";
    }
    this.tubes.forEach((t, i) => this.tube(t, this.xs[i], { time: time + i * 1.7, bottom, r, pipe: pipe + ph }));
  }
  tube(t, x, { time, bottom, r, pipe }) {
    const { c, tw } = this, l = x - tw / 2, top = TOP, level = bottom - t.fill * (bottom - this.y(t.depth)), e = tw * 0.085, tilt = Math.sin(time * 3.1) * t.slosh * 0.8;
    const body = () => { c.beginPath(); c.moveTo(l, top); c.lineTo(l, bottom - r); c.quadraticCurveTo(l, bottom, l + r, bottom); c.lineTo(l + tw - r, bottom); c.quadraticCurveTo(l + tw, bottom, l + tw, bottom - r); c.lineTo(l + tw, top); };
    body(); c.fillStyle = "#ffffff4d"; c.fill();
    if (t.fill > 0.004) {
      c.save(); body(); c.clip();
      const g = c.createLinearGradient(l, 0, l + tw, 0); g.addColorStop(0, WINE_DEEP); g.addColorStop(0.28, WINE); g.addColorStop(0.8, WINE); g.addColorStop(1, WINE_DEEP);
      c.fillStyle = g; c.beginPath(); c.moveTo(l, level - tilt); c.bezierCurveTo(l + tw * 0.3, level + e, l + tw * 0.7, level + e, l + tw, level + tilt); c.lineTo(l + tw, bottom + 2); c.lineTo(l, bottom + 2); c.fill();
      c.fillStyle = WINE_TOP; c.beginPath(); c.moveTo(l, level - tilt); c.bezierCurveTo(l + tw * 0.3, level + e, l + tw * 0.7, level + e, l + tw, level + tilt); c.bezierCurveTo(l + tw * 0.7, level - e, l + tw * 0.3, level - e, l, level - tilt); c.fill();
      c.restore();
    }
    if (t.ghost) { const y = this.y(t.depth); c.strokeStyle = WINE; c.lineWidth = 2; c.setLineDash([6, 6]); c.beginPath(); c.moveTo(l + 5, y); c.lineTo(l + tw - 5, y); c.stroke(); c.setLineDash([]); }
    if (this.handles && t.fill > 0.85) { // something to grab
      const y = level, s = 13; c.fillStyle = "#e6efe1"; c.strokeStyle = INK; c.lineWidth = 2; c.beginPath(); c.arc(x, y, s, 0, 7); c.fill(); c.stroke();
      c.beginPath(); c.moveTo(x - 4.5, y - 2.5); c.lineTo(x, y - 7); c.lineTo(x + 4.5, y - 2.5); c.moveTo(x - 4.5, y + 2.5); c.lineTo(x, y + 7); c.lineTo(x + 4.5, y + 2.5); c.stroke();
    }
    c.strokeStyle = "#14251b80"; c.lineWidth = 1.25; c.beginPath(); // graduations
    for (let d = 0; d <= 64; d += 4) { const y = this.y(d), long = d % 16 === 0; c.moveTo(l + tw - 3, y); c.lineTo(l + tw - (long ? tw * 0.26 : tw * 0.14), y); } c.stroke();
    c.fillStyle = "#ffffff59"; c.beginPath(); c.roundRect(l + tw * 0.12, top + 14, tw * 0.07, bottom - top - 40, 4); c.fill();
    body(); c.strokeStyle = INK; c.lineWidth = 2.5; c.lineJoin = "round"; c.stroke(); c.beginPath(); c.ellipse(x, top, tw / 2 + 3, e * 0.8, 0, 0, 7); c.fillStyle = "#e6efe1"; c.fill(); c.lineWidth = 2; c.stroke();
    c.beginPath(); c.moveTo(x - 5, bottom + 1); c.lineTo(x - 5, bottom + 4); c.moveTo(x + 5, bottom + 1); c.lineTo(x + 5, bottom + 4); c.stroke();
    // the cup that catches what comes back
    const cw = Math.min(tw * 0.62, 58), ct = pipe + 13, cb = this.h - 43, cup = () => { c.beginPath(); c.moveTo(x - cw / 2, ct); c.lineTo(x - cw / 2 + 4, cb); c.lineTo(x + cw / 2 - 4, cb); c.lineTo(x + cw / 2, ct); };
    c.fillStyle = INK; c.fillRect(x - 4, pipe + 2, 8, 5);
    if (t.toCup - t.cup > 0.012) { c.strokeStyle = WINE; c.lineWidth = 3; c.beginPath(); c.moveTo(x, pipe + 7); c.lineTo(x + Math.sin(time * 22) * 0.8, cb - 3); c.stroke(); }
    if (t.cup > 0.004) { c.save(); cup(); c.clip(); c.fillStyle = WINE; const y = cb - t.cup * (cb - ct - 4); c.fillRect(x - cw / 2, y, cw, cb - y + 1); c.restore(); }
    cup(); c.lineWidth = 2; c.strokeStyle = INK; c.stroke();
  }
}

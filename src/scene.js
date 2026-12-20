// Five graduated glass cylinders, one per buyer. The liquid stands as high as the price that buyer paid, and one red
// line marks the best price of the minute. When the minute closes, every liquid settles to that line: what was above
// it is the refund. Built with `npm run scene` into public/scene.js.
// The page decides where the glass stands: every [data-hang] element is a stage, and the glass moves between them on scroll.
// Same contract as the old chains (set, yank, say, best, toCalm, held, lit, near, list), so app.js barely changes.
import {
  ACESFilmicToneMapping, AmbientLight, BackSide, CanvasTexture, CircleGeometry, Color, CylinderGeometry, DirectionalLight, DoubleSide, FrontSide, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial, SRGBColorSpace,
  Vector2, WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const K = 64, N = 5, FOV = 24, DIST = 30;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t, smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const still = matchMedia("(prefers-reduced-motion: reduce)");
const WATER = new Color("#2aa3b0"), DEEP = new Color("#0b6b75"), RED = new Color("#d6342c"), INK = new Color("#0e1a1d");

const NOISE = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}`;

// Glass drawn the way a photographer lights it on white: nearly clear in the middle, bright at the edges (Fresnel), and two
// thin vertical highlights from a softbox. Cheaper than real refraction, and on a light page it reads better.
const VIEW = `varying vec3 vN;varying vec3 vV;varying vec2 vU;varying float vY;
void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);vU=uv;vY=position.y;gl_Position=projectionMatrix*mv;}`;
const GLASS = `varying vec3 vN;varying vec3 vV;varying vec2 vU;varying float vY;uniform float op,back;
void main(){vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;float f=pow(1.-abs(dot(n,normalize(vV))),2.4);
  float s1=exp(-pow((n.x+.5)/.07,2.)),s2=exp(-pow((n.x-.66)/.045,2.))*.55,foot=smoothstep(.12,.06,vY);
  float a=(.035+f*.62+(s1+s2)*.55+foot*.16)*mix(1.,.45,back);vec3 c=mix(vec3(.80,.90,.91),vec3(1.),clamp(s1+s2+f*.4,0.,1.));
  gl_FragColor=vec4(c,clamp(a,0.,1.)*op);}`;
const LIQUID = `varying vec3 vN;varying vec3 vV;varying vec2 vU;varying float vY;uniform float op,warm;
void main(){vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;float f=pow(1.-abs(dot(n,normalize(vV))),1.6);
  vec3 body=mix(vec3(.47,.79,.82),vec3(.05,.43,.48),f*.85+warm*.12);body=mix(body,vec3(.70,.90,.91),smoothstep(.82,1.,vU.y)*.5);
  float s=exp(-pow((n.x+.5)/.08,2.))*.35;gl_FragColor=vec4(body+s,(.78+f*.18)*op);}`;

export class Vessels {
  constructor(canvas, { onFrame }) {
    this.canvas = canvas; this.onFrame = onFrame; this.calm = 0; this.toCalm = 0; this.held = 40; this.lit = -1; this.best = null; this.time = 0; this.last = 0; this.word = ""; this.nextWord = ""; this.wordIn = 0;
    this.list = Array.from({ length: N }, (_, i) => ({ depth: 10, to: 10, v: 0, drop: 0, toDrop: 0, warm: 0, toWarm: 0, gone: 0, toGone: 0, slosh: 0, sv: 0, jerk: 0, jv: 0, x: 0, y: 0, size: 60, phase: i * 1.7 }));
    const r = this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    r.setClearColor(0x000000, 0); r.toneMapping = ACESFilmicToneMapping; r.toneMappingExposure = 1.05; r.outputColorSpace = SRGBColorSpace;
    this.scene = new Scene(); this.camera = new PerspectiveCamera(FOV, 1, 1, 120); this.camera.position.z = DIST;
    const gen = new PMREMGenerator(r); this.scene.environment = gen.fromScene(new RoomEnvironment(), 0.03).texture; gen.dispose();
    const key = new DirectionalLight(0xffffff, 1.6); key.position.set(-8, 14, 12); this.scene.add(key, new AmbientLight(0xffffff, 0.35));
    this.floor(); this.type(); this.glass();
    this.resize(); addEventListener("resize", () => this.resize()); addEventListener("scroll", () => this.wake(), { passive: true });
    addEventListener("pointermove", (e) => { this.push(e); this.wake(); }, { passive: true });
    document.addEventListener("visibilitychange", () => this.wake()); still.addEventListener("change", () => this.wake());
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.dead = true; document.documentElement.classList.remove("gl"); });
  }

  /* ---- what is in the picture ---- */
  /** Where the glass stands: a soft contact shadow under each foot and light bent through the water. */
  floor() {
    this.floorU = { t: { value: 0 }, xs: { value: new Array(N).fill(0) }, ws: { value: new Array(N).fill(0) }, lv: { value: new Array(N).fill(0) }, a: { value: 1 }, aspect: { value: 1 } };
    this.floorMesh = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({ transparent: true, depthWrite: false, toneMapped: false, uniforms: this.floorU,
      vertexShader: "varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec2 u;uniform float t,a,aspect;uniform float xs[${N}],ws[${N}],lv[${N}];${NOISE}
      void main(){float sh=0.,ca=0.;
        for(int i=0;i<${N};i++){vec2 d=vec2((u.x-xs[i])/max(ws[i],.001),(u.y-.5)*3.2);float r=length(d);
          sh+=exp(-r*r*2.4)*.55;
          vec2 q=vec2((u.x-xs[i])/max(ws[i],.001)*.9+.35,(u.y-.42)*2.6);float rr=length(q);
          float c=noise(vec2(q.x*3.+t*.22,q.y*4.-t*.16))*.6+noise(vec2(q.x*5.-t*.14,q.y*3.+t*.2))*.4;
          ca+=smoothstep(.45,.9,c)*exp(-rr*rr*3.)*lv[i]*.3;}
        vec3 col=mix(vec3(.05,.12,.13),vec3(.16,.64,.69),ca/(ca+sh*.6+.001));float al=clamp(sh*.32+ca*.55,0.,1.)*a;
        al*=smoothstep(0.,.25,u.y)*smoothstep(1.,.7,u.y)*smoothstep(0.,.08,u.x)*smoothstep(1.,.92,u.x);
        gl_FragColor=vec4(col,al);}` }));
    this.floorMesh.renderOrder = -5; this.scene.add(this.floorMesh);
  }
  /** A large word behind the glass: the price everyone ended at. */
  type() {
    this.wordCanvas = document.createElement("canvas"); this.wordCanvas.width = 2048; this.wordCanvas.height = 640; this.wordTex = new CanvasTexture(this.wordCanvas); this.wordTex.anisotropy = 4;
    this.wordU = { map: { value: this.wordTex }, k: { value: 0 }, a: { value: 0 } };
    this.wordMesh = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({ transparent: true, depthWrite: false, toneMapped: false, uniforms: this.wordU,
      vertexShader: "varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: "varying vec2 u;uniform sampler2D map;uniform float k,a;void main(){float r=clamp(k*1.4-u.x*.4,0.,1.);r=1.-pow(1.-r,3.);float m=u.y>r?0.:texture2D(map,u).a;gl_FragColor=vec4(.055,.102,.114,m*a*.055);}" }));
    this.wordMesh.position.z = -6; this.wordMesh.renderOrder = -4; this.scene.add(this.wordMesh);
  }
  glass() {
    // a graduated cylinder: thin wall, a pouring lip, a heavy round foot
    const R = 0.5, H = 1, wall = 0.035, prof = [[R * 1.3, 0], [R * 1.36, 0.012], [R * 1.36, 0.04], [R * 1.25, 0.055], [R + wall, 0.065], [R + wall, H], [R + wall * 2.2, H + 0.008], [R + wall * 2.2, H + 0.02], [R - 0.005, H + 0.02], [R - 0.005, 0.085], [0.001, 0.085]];
    const lathe = (pts, seg = 64) => new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), seg);
    this.tubeGeo = lathe(prof); this.tubeGeo.computeVertexNormals();
    this.liquidGeo = new CylinderGeometry(R - 0.012, R - 0.012, 1, 48, 1, true); this.liquidGeo.translate(0, 0.5, 0);
    this.capGeo = new CircleGeometry(R - 0.012, 48); this.capGeo.rotateX(-Math.PI / 2);
    this.ticks = this.tickTexture();
    this.tickGeo = new CylinderGeometry(R + wall + 0.004, R + wall + 0.004, 1, 48, 1, true, -0.7, 1.4); this.tickGeo.translate(0, 0.5, 0);
    this.vessels = this.list.map(() => {
      const g = new Group();
      const shader = (frag, uniforms, side) => new ShaderMaterial({ vertexShader: VIEW, fragmentShader: frag, uniforms, transparent: true, depthWrite: false, toneMapped: false, side });
      const tubeU = { op: { value: 1 }, back: { value: 0 } }, innerU = { op: { value: 1 }, back: { value: 1 } }, liquidU = { op: { value: 1 }, warm: { value: 0 } };
      const tubeMat = shader(GLASS, tubeU, FrontSide), innerMat = shader(GLASS, innerU, BackSide), liquidMat = shader(LIQUID, liquidU, DoubleSide);
      const capMat = new MeshBasicMaterial({ color: new Color("#a9dde1"), transparent: true, opacity: 0.95, toneMapped: false, depthWrite: false });
      const tickMat = new MeshBasicMaterial({ map: this.ticks, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.85 });
      const inner = new Mesh(this.tubeGeo, innerMat), tube = new Mesh(this.tubeGeo, tubeMat), liquid = new Mesh(this.liquidGeo, liquidMat), cap = new Mesh(this.capGeo, capMat), tick = new Mesh(this.tickGeo, tickMat);
      inner.renderOrder = 0; liquid.renderOrder = 1; cap.renderOrder = 2; tube.renderOrder = 3; tick.renderOrder = 4;
      g.add(inner, liquid, cap, tube, tick); this.scene.add(g);
      return { g, tube, inner, liquid, cap, tick, tubeU, innerU, liquidU, capMat, tickMat };
    });
    // the level: one thin red line across all five glasses, at the best price
    this.levelMat = new MeshBasicMaterial({ color: RED, transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
    this.level = new Mesh(new PlaneGeometry(1, 1), this.levelMat); this.level.renderOrder = 6; this.scene.add(this.level);
    // in the close-up: the band of prices one code reveals
    this.bandMat = new MeshBasicMaterial({ color: RED, transparent: true, opacity: 0, toneMapped: false, depthWrite: false });
    this.band = new Mesh(new PlaneGeometry(1, 1), this.bandMat); this.band.renderOrder = 5; this.scene.add(this.band);
  }
  tickTexture() {
    const c = document.createElement("canvas"); c.width = 256; c.height = 1024; const g = c.getContext("2d"); g.clearRect(0, 0, 256, 1024); g.fillStyle = "#0e1a1d";
    for (let i = 0; i <= 32; i++) { const y = 1024 - 40 - (i / 32) * 900, long = i % 4 === 0; g.globalAlpha = long ? 0.5 : 0.28; g.fillRect(128 - (long ? 40 : 20), y - 1, long ? 80 : 40, 2); }
    const t = new CanvasTexture(c); t.anisotropy = 4; t.colorSpace = SRGBColorSpace; return t;
  }

  /* ---- what the page may ask for ---- */
  set(i, to, jump) {
    const c = this.list[i]; if (to.depth !== undefined) c.to = to.depth; if (to.drop !== undefined) c.toDrop = to.drop; if (to.warm !== undefined) c.toWarm = to.warm; if (to.gone !== undefined) c.toGone = to.gone;
    if (jump || still.matches) { c.depth = c.to; c.v = 0; c.drop = c.toDrop; c.warm = c.toWarm; c.gone = c.toGone; } this.wake();
  }
  /** Somebody shakes glass i; the contract holds it. */
  yank(i) { const c = this.list[i]; if (!still.matches) { c.jv += 6; c.sv += 2.2; } c.warm = 1.4; this.wake(); }
  say(word) { if (word === this.nextWord) return; this.nextWord = word; this.wake(); }
  /** A pointer passing over a glass makes the water move a little. */
  push(e) { if (still.matches) return; for (const c of this.list) if (Math.abs(e.clientX - c.x) < c.size * 0.5 && Math.abs(e.clientY - c.y) < c.size * 2.5) c.sv += clamp((e.movementX || 0) * 0.02, -0.4, 0.4); }

  /* ---- layout: blend the two stages nearest to the middle of the window ---- */
  resize() {
    const w = this.w = document.documentElement.clientWidth, h = this.h = innerHeight; this.renderer.setPixelRatio(Math.min(w < 700 ? 1.75 : 1.5, devicePixelRatio || 1) * (this.sharp ?? 1)); this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.unit = (2 * DIST * Math.tan((FOV * Math.PI) / 360)) / h; this.stages = [...document.querySelectorAll("[data-hang]")]; this.wake();
  }
  stage(el) {
    const r = el.getBoundingClientRect(), d = el.dataset, size = +getComputedStyle(el).getPropertyValue("--size") || 90;
    const x = d.hang === "one" ? Array.from({ length: N }, (_, i) => (i ? r.right + this.w * 0.45 + i * 260 : r.left + r.width / 2)) : Array.from({ length: N }, (_, i) => r.left + (r.width * (i + 0.5)) / N);
    const small = this.w < 900, veil = small && d.veilSmall !== undefined ? +d.veilSmall : +(d.veil ?? 0);
    return { x, top: r.top + size * 0.75, bottom: r.bottom - size * 1.15, size, one: d.hang === "one" ? 1 : 0, calm: +(d.calm ?? 0), dim: +(d.dim ?? 0), level: +(d.level ?? 0), word: +(d.word ?? 0), wx: +(d.wx ?? 0.5), wy: +(d.wy ?? 0.5), ww: +(d.ww ?? 0.94), hide: +(d.hide ?? 0), veil };
  }
  where() {
    const mid = this.h * 0.5, S = this.stages, secs = S.map((s) => (s.closest("section,footer") ?? s).getBoundingClientRect()); let i = secs.findIndex((r) => r.bottom > mid); if (i < 0) i = S.length - 1;
    const a = this.stage(S[i]), reach = this.h * 0.42; let b = null, t = 0;
    if (i + 1 < S.length && secs[i].bottom - mid < reach) { b = this.stage(S[i + 1]); t = 0.5 * (1 - (secs[i].bottom - mid) / reach); } else if (i > 0 && mid - secs[i].top < reach) { b = this.stage(S[i - 1]); t = 0.5 * (1 - (mid - secs[i].top) / reach); }
    this.near = S[i]; if (!b) return a; t = smooth(t); const o = { x: a.x.map((v, j) => mix(v, b.x[j], t)) }; for (const k of Object.keys(a)) if (k !== "x") o[k] = mix(a[k], b[k], t); return o;
  }

  /* ---- time ---- */
  wake() { if (this.dead || this.on || document.hidden) return; this.on = true; this.last = performance.now(); requestAnimationFrame((n) => this.frame(n)); }
  /** Slow machine or battery saver: draw fewer pixels instead of fewer frames. Text is HTML, so it stays sharp. */
  pace(now) {
    const gap = now - (this.seen ?? now); this.seen = now; if (gap <= 0 || gap > 200) return; this.gaps = this.gaps ?? []; this.gaps.push(gap); if (this.gaps.length < 30) return;
    const mid = this.gaps.sort((a, b) => a - b)[15]; this.gaps = []; this.sharp = this.sharp ?? 1; if (mid > 21 && this.sharp > 0.6) { this.sharp = Math.max(0.6, this.sharp * 0.8); this.resize(); }
  }
  frame(now) {
    this.pace(now);
    if (document.hidden || this.dead) { this.on = false; return; }
    const quiet = still.matches, dt = quiet ? 0 : Math.min(0.033, (now - this.last) / 1000), ease = (k) => (quiet ? 1 : 1 - Math.exp(-dt * k)); this.last = now; this.time += dt;
    const L = this.where(), t = this.time, u = this.unit; this.calm += (Math.max(this.near === this.stages[0] ? this.toCalm : 0, L.calm) - this.calm) * ease(1.6);
    const moved = scrollY - (this.scrolled ?? scrollY); this.scrolled = scrollY; if (!quiet && moved) this.list.forEach((c, i) => { c.sv += clamp(moved * 0.002, -0.15, 0.15) * (i % 2 ? 1 : -0.8); }); // the water feels the page move
    const deepest = Math.max(...this.list.filter((c) => c.toGone < 0.5).map((c) => c.depth), 0);
    for (const c of this.list) { // a liquid level on a spring: it arrives, overshoots a little, and settles
      if (quiet) { c.depth = c.to; c.drop = c.toDrop; } else { c.v += ((c.to - c.depth) * 60 - c.v * 10) * dt; c.depth += c.v * dt; }
      c.drop += (c.toDrop - c.drop) * ease(4); c.warm += (c.toWarm - c.warm) * ease(3.5); c.gone += (c.toGone - c.gone) * ease(3);
      c.sv += (-c.slosh * 30 - c.sv * 2.2) * dt; c.slosh += c.sv * dt; c.jv += (-c.jerk * 380 - c.jv * 14) * dt; c.jerk += c.jv * dt;
    }
    if (this.toHeld !== undefined) this.held += (this.toHeld - this.held) * ease(9);
    const X = (px) => (px - this.w / 2) * u, Y = (py) => (this.h / 2 - py) * u;
    const size = L.size, s = size * u, R = s * 0.3, glassTop = L.top - size * 0.95, foot = L.bottom + size * 1.05; // in pixels
    const tall = (foot - glassTop) * u, fy = Y(foot), alive = (1 - L.hide) * (1 - L.dim * 0.55);
    const surf = { xs: [], ws: [], lv: [] }; let left = Infinity, right = -Infinity;
    this.list.forEach((c, i) => {
      const v = this.vessels[i], one = i ? 0 : L.one, scale = 1 + one * 0.6;
      const flat = one > 0.5 ? this.held : mix(c.depth, deepest, L.level), py = mix(L.top, L.bottom, flat / K); // the liquid surface, in pixels
      const lift = (1 - c.drop) * this.h * 1.15 + L.hide * this.h * 0.9, bob = quiet ? 0 : Math.sin(t * 0.6 + c.phase) * 0.006;
      c.x = L.x[i]; c.y = py + lift; c.size = size;
      const gone = c.gone * (1 - one), show = (1 - gone * 0.85) * alive * (one > 0.5 && i ? 0 : 1);
      const wx = X(c.x), wy = fy - lift * u + c.jerk * s * 0.06;
      v.g.position.set(wx, wy, 0); v.g.rotation.set(0, 0, c.slosh * 0.035 + bob); v.g.visible = show > 0.02;
      v.tube.scale.set(R * 2 * scale, tall * scale, R * 2 * scale); v.tick.scale.set(R * 2 * scale, tall * scale * 0.9, R * 2 * scale); v.tick.position.y = tall * scale * 0.08;
      const floorY = tall * scale * 0.13, level = Math.max(floorY + 0.001, (fy - Y(py)) * 0 + (Y(py) - fy) * scale);
      v.liquid.position.y = floorY; v.liquid.scale.set(R * 2 * scale, Math.max(0.001, level - floorY), R * 2 * scale);
      v.cap.position.y = level; v.cap.scale.setScalar(R * 2 * scale); v.cap.rotation.set(c.slosh * 0.25, 0, c.slosh * 0.18);
      const warm = clamp(Math.max(c.warm, L.level), 0, 1.4);
      v.inner.scale.copy(v.tube.scale); v.liquidU.warm.value = warm; v.liquidU.op.value = show; v.capMat.opacity = 0.95 * show; v.tubeU.op.value = show; v.innerU.op.value = show; v.tickMat.opacity = 0.8 * show;
      if (show > 0.3 && one < 0.5) { left = Math.min(left, wx - R * 1.4); right = Math.max(right, wx + R * 1.4); }
      surf.xs.push(0); surf.ws.push(0); surf.lv.push(show);
    });
    // the floor sits under the feet and spans all five glasses
    const span = Math.max(4, (L.x[N - 1] - L.x[0]) * u + s * 3), fx = X((L.x[0] + L.x[N - 1]) / 2) * (1 - L.one) + X(L.x[0]) * L.one;
    this.floorMesh.position.set(fx, fy + s * 0.05 - L.hide * this.h * 0.9 * u, -0.6); this.floorMesh.scale.set(span * 1.25, s * 2.2, 1);
    this.list.forEach((c, i) => { surf.xs[i] = 0.5 + (X(c.x) - fx) / (span * 1.25); surf.ws[i] = (R * 2.2 * (i || !L.one ? 1 : 1.6)) / (span * 1.25); });
    this.floorU.xs.value = surf.xs; this.floorU.ws.value = surf.ws; this.floorU.lv.value = surf.lv; this.floorU.t.value = t; this.floorU.a.value = alive;
    // the level line: on whenever a best price is known
    const on = this.best === null ? 0 : 1, want = Math.max(on * (this.calm > 0.3 ? 1 : 0.75), L.level) * (1 - L.one) * (1 - L.hide) * (1 - L.dim);
    this.levelMat.opacity += (want - this.levelMat.opacity) * ease(4);
    const by = Y(mix(L.top, L.bottom, (this.best ?? deepest) / K)); if (isFinite(left)) { this.level.position.set((left + right) / 2, by, R * 1.6); this.level.scale.set(right - left + s * 0.6, Math.max(u * 2, s * 0.022), 1); }
    // the close-up: the prices one code reveals glow red on the glass
    const lit = this.lit >= 0 && L.one > 0.5, v0 = this.vessels[0], sc = 1.6;
    this.bandMat.opacity += ((lit ? 0.22 : 0) * L.one - this.bandMat.opacity) * ease(6);
    if (lit) { const a = Y(mix(L.top, L.bottom, this.lit / K)), b = Y(mix(L.top, L.bottom, this.held / K)), lo = fy + (Math.min(a, b) - fy) * sc, hi = fy + (Math.max(a, b) - fy) * sc; this.band.position.set(v0.g.position.x, (lo + hi) / 2, R * sc * 1.1); this.band.scale.set(R * 2.6 * sc, Math.max(0.05, hi - lo), 1); }
    // the word behind
    if (this.nextWord !== this.word) { this.wordIn -= quiet ? 1 : dt * 4; if (this.wordIn <= 0) { this.wordIn = 0; this.word = this.nextWord; this.drawWord(); } } else this.wordIn = quiet ? 1 : Math.min(1, this.wordIn + dt * 0.95 * (L.word > 0.4 ? 1 : 0));
    this.wordU.k.value = this.wordIn; this.wordU.a.value = L.word * (this.word ? 1 : 0);
    const fz = (DIST + 6) / DIST, ww = Math.min(this.w * (this.w < 900 ? 0.94 : L.ww), this.h * 1.75) * u * fz; this.wordMesh.scale.set(ww, ww * 0.3125, 1); this.wordMesh.position.x = X((this.w < 900 ? 0.5 : L.wx) * this.w) * fz; this.wordMesh.position.y = Y((this.w < 900 ? 0.2 : L.wy) * this.h) * fz;
    // when nothing moves but the light on the floor, draw every other frame: the glass is costly and the light is slow
    const busy = moved || this.list.some((c) => Math.abs(c.v) > 0.01 || Math.abs(c.sv) > 0.002 || Math.abs(c.jv) > 0.01 || Math.abs(c.to - c.depth) > 0.01 || Math.abs(c.toDrop - c.drop) > 0.002) || Math.abs(this.levelMat.opacity - want) > 0.01 || this.wordIn < 1;
    this.skip = busy ? false : !this.skip; if (!this.skip) { this.renderer.render(this.scene, this.camera); } this.onFrame?.(this.list, L);
    if (quiet) { this.on = false; return; } requestAnimationFrame((x) => this.frame(x));
  }
  drawWord() { const c = this.wordCanvas.getContext("2d"), W = 2048, H = 640; c.clearRect(0, 0, W, H); let s = 560; const font = () => { c.font = `700 ${s}px "Host Grotesk", system-ui, sans-serif`; }; font(); const m = c.measureText(this.word).width; if (m > W - 40) { s = (s * (W - 40)) / m; font(); } c.fillStyle = "#000"; c.textBaseline = "middle"; c.textAlign = "center"; c.letterSpacing = "-12px"; c.fillText(this.word, W / 2, H / 2 + 20); this.wordTex.needsUpdate = true; }
}
export { Vessels as Chains };

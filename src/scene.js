// Five iron chains, one per buyer. A price is a place on a hash chain, and deeper is cheaper, so the weight that hangs
// lowest is the best price. Built with `npm run scene` into public/scene.js.
// The page decides where things hang: every [data-hang] element is a stage, and the chains move between them on scroll.
import {
  AdditiveBlending, AmbientLight, BackSide, BoxGeometry, BufferGeometry, CanvasTexture, Color, CurvePath, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, InstancedMesh,
  LatheGeometry, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PMREMGenerator, PerspectiveCamera, PlaneGeometry, PointLight, RepeatWrapping, Scene, ShaderMaterial,
  SRGBColorSpace, TubeGeometry, Vector2, Vector3, Curve, WebGLRenderer, ACESFilmicToneMapping,
} from "three";

const K = 64, N = 5, FOV = 24, DIST = 30;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t, smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const still = matchMedia("(prefers-reduced-motion: reduce)");

/** A link: two straight sides joined by two half circles. */
class Stadium extends Curve {
  constructor(r, l) { super(); this.r = r; this.l = l; }
  getPoint(t, out = new Vector3()) {
    const { r, l } = this, arc = Math.PI * r, all = 2 * (arc + l); let s = t * all;
    if (s < l) return out.set(r, s - l / 2, 0); s -= l; if (s < arc) return out.set(Math.cos(s / r) * r, l / 2 + Math.sin(s / r) * r, 0); s -= arc;
    if (s < l) return out.set(-r, l / 2 - s, 0); s -= l; return out.set(-Math.cos(s / r) * r, -l / 2 - Math.sin(s / r) * r, 0);
  }
}

const NOISE = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<5;i++){v+=a*noise(p);p=m*p;a*=.5;}return v;}`;

export class Chains {
  constructor(canvas, { onFrame }) {
    this.canvas = canvas; this.onFrame = onFrame; this.mouse = new Vector2(0.5, 0.5); this.aim = new Vector2(0.5, 0.5); this.calm = 0; this.toCalm = 0; this.held = 40; this.lit = -1; this.best = null; this.time = 0; this.last = 0; this.word = ""; this.wordIn = 0;
    this.list = Array.from({ length: N }, (_, i) => ({ depth: 10, to: 10, v: 0, drop: 0, toDrop: 0, warm: 0, toWarm: 0, sway: 0, sv: 0, jerk: 0, jv: 0, gone: 0, toGone: 0, spin: i * 1.3, x: 0, y: 0, size: 60 }));
    const r = this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }); r.toneMapping = ACESFilmicToneMapping; r.toneMappingExposure = 1.15; r.outputColorSpace = SRGBColorSpace;
    this.scene = new Scene(); this.camera = new PerspectiveCamera(FOV, 1, 1, 120); this.camera.position.z = DIST;
    this.sky(); this.studio(); this.silk(); this.type(); this.iron();
    this.resize(); addEventListener("resize", () => this.resize()); addEventListener("scroll", () => this.wake(), { passive: true });
    addEventListener("pointermove", (e) => { const x = e.clientX / innerWidth, y = e.clientY / innerHeight; this.push(e, x - this.aim.x); this.aim.set(x, y); this.wake(); }, { passive: true });
    document.addEventListener("visibilitychange", () => this.wake()); still.addEventListener("change", () => this.wake());
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.dead = true; document.documentElement.classList.remove("gl"); });
  }

  /* ---- what is in the picture ---- */
  sky() {
    this.skyU = { t: { value: 0 }, res: { value: new Vector2(1, 1) }, m: { value: this.mouse }, s: { value: 0 }, dim: { value: 0 }, ray: { value: 0.7 } };
    const m = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, uniforms: this.skyU,
      vertexShader: "varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,1.,1.);}",
      fragmentShader: `varying vec2 u;uniform float t,s,dim,ray;uniform vec2 res,m;${NOISE}
      void main(){float a=res.x/res.y;vec2 p=vec2((u.x-.5)*a,u.y-.5);vec2 q=p*1.5+vec2(t*.008,-s*.35);
        float w=fbm(q+vec2(0.,t*.006)),c=fbm(q*1.3+w*1.5+vec2(t*.012,0.));c=smoothstep(.30,.80,c);c*=c*1.25;
        vec2 o=vec2((ray-.5)*a+(m.x-.5)*.08,.78);vec2 d=p-o;float ang=atan(d.x,-d.y);
        float rays=noise(vec2(ang*9.+t*.05,1.))*.6+noise(vec2(ang*23.-t*.04,7.))*.4;rays=smoothstep(.38,.95,rays)*exp(-length(d)*1.35)*smoothstep(1.15,.1,abs(ang));
        vec3 col=mix(vec3(.010,.013,.022),vec3(.165,.195,.285),c*(.35+.65*smoothstep(-.62,.5,p.y)));
        col+=vec3(.50,.56,.70)*rays*.42;col+=vec3(.11,.13,.19)*exp(-length(d)*1.5);
        col*=1.-smoothstep(.25,1.1,length(p*vec2(.82,1.15)))*.75;col*=1.-dim;
        col+=(hash(gl_FragCoord.xy+fract(t)*61.)-.5)*.022;gl_FragColor=vec4(pow(max(col,0.),vec3(.88)),1.);}` }));
    m.frustumCulled = false; m.renderOrder = -10; this.scene.add(m);
  }
  studio() { // strip lights, only ever seen as reflections in the metal
    const room = new Scene(), wall = new Mesh(new BoxGeometry(40, 40, 40), new MeshBasicMaterial({ color: 0x05070b, side: BackSide })); room.add(wall);
    const strip = (x, y, z, w, h, power, tint = 0xdfe8ff) => { const s = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(tint).multiplyScalar(power), side: DoubleSide })); s.position.set(x, y, z); s.lookAt(0, 0, 0); room.add(s); };
    strip(-14, 4, 6, 2.2, 26, 9); strip(15, 2, 3, 1.4, 30, 13); strip(5, 17, 4, 20, 3, 7); strip(-6, 1, 17, 0.7, 20, 4); strip(10, -14, 8, 14, 1.4, 1.6, 0xffe2b0); strip(2, 6, -17, 18, 5, 2.4, 0x8fa5d8);
    const gen = new PMREMGenerator(this.renderer); this.scene.environment = gen.fromScene(room, 0.015).texture; gen.dispose();
    const key = new DirectionalLight(0xe6edff, 2.2); key.position.set(6, 12, 9); this.warm = new PointLight(0xffd9a0, 0, 9, 1.6); this.warm.position.z = 3; this.scene.add(key, this.warm, new AmbientLight(0x8090b0, 0.12));
  }
  silk() {
    this.silkU = { t: { value: 0 }, calm: { value: 0 }, m: { value: new Vector3() }, a: { value: 1 }, warm: { value: 0 } }; this.bands = new Group(); const geo = new PlaneGeometry(1, 1, 220, 26);
    for (let i = 0; i < 4; i++) {
      const u = { ...this.silkU, k: { value: i } }, m = new Mesh(geo, new ShaderMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, toneMapped: false, uniforms: u,
        vertexShader: `varying vec2 u;varying float lift;uniform float t,calm,k;uniform vec3 m;
        void main(){u=uv;vec3 p=position;float W=34.;p.x*=W;float x=p.x,f=uv.y-.5,s=k*1.7,live=1.-calm*.93;
          float wave=sin(x*.22+t*.32+s)*1.5+sin(x*.47-t*.21+s*2.)*.7+sin(x*.11+t*.13)*1.1;float twist=sin(x*.19+t*.24+s*1.3);
          float wide=mix(.12,(.5+1.5*abs(twist))*(1.2+.3*k),live);p.y=wave*live*(.75+.2*k)+f*wide*(1.+.5*sin(x*.31+s))+(k-1.5)*.55*live;
          p.z=(f*twist*2.4+cos(x*.25+s+t*.2)*1.2)*live;vec2 d=p.xy-m.xy;p.y+=d.y*exp(-dot(d,d)*.22)*m.z*.7;lift=twist+f;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
        fragmentShader: `varying vec2 u;varying float lift;uniform float t,calm,k,a,warm;${NOISE}
        void main(){float n=noise(vec2(u.x*5.+t*.05,k*9.)),y=u.y+n*.06;float fine=pow(.5+.5*sin(y*170.+noise(vec2(u.x*9.-t*.12,y*13.+k))*9.),7.);float wide=pow(.5+.5*sin(y*31.+k*2.+n*5.),4.);
          float sheen=smoothstep(.1,1.,.5+.5*sin(lift*3.2+u.x*7.+t*.15));float edge=smoothstep(0.,.07,u.y)*smoothstep(1.,.93,u.y),rim=exp(-min(u.y,1.-u.y)*60.);
          float ends=smoothstep(0.,.16,u.x)*smoothstep(1.,.8,u.x);float body=exp(-pow((u.y-.5)*3.2,2.));fine*=1.-calm;wide=mix(wide,body*.9,calm);float l=(fine*.30+wide*.13+.018)*(.25+sheen*1.25)*edge+rim*mix(.16,.05,calm);
          vec3 c=mix(vec3(.66,.73,.90),vec3(1.,.86,.62),clamp(warm,0.,1.)*.8);gl_FragColor=vec4(c*l*ends*a*mix(.72,.95,calm),1.);}` }));
      m.frustumCulled = false; m.position.z = -4 - i * 0.6; m.renderOrder = -6 + i; this.bands.add(m);
    }
    this.scene.add(this.bands);
  }
  type() { // the huge word that hangs behind the iron
    this.wordCanvas = document.createElement("canvas"); this.wordCanvas.width = 2048; this.wordCanvas.height = 640; this.wordTex = new CanvasTexture(this.wordCanvas); this.wordTex.anisotropy = 4;
    this.wordU = { map: { value: this.wordTex }, k: { value: 0 }, a: { value: 0 } };
    this.wordMesh = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({ transparent: true, depthWrite: false, toneMapped: false, uniforms: this.wordU, vertexShader: "varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: "varying vec2 u;uniform sampler2D map;uniform float k,a;void main(){float w=u.x*.45,r=clamp(k*1.45-w,0.,1.);r=1.-pow(1.-r,3.);vec2 p=vec2(u.x,u.y+(1.-r)*1.02);float m=p.y>1.?0.:texture2D(map,p).a;vec3 c=mix(vec3(.46,.50,.60),vec3(.94,.955,.985),smoothstep(.08,.75,u.y));gl_FragColor=vec4(c,m*a);}" }));
    this.wordMesh.position.z = -3; this.wordMesh.renderOrder = -1; this.scene.add(this.wordMesh);
  }
  iron() {
    const grain = document.createElement("canvas"); grain.width = grain.height = 256; const g = grain.getContext("2d"); g.fillStyle = "#8a8a8a"; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) { const v = 70 + Math.random() * 150; g.strokeStyle = `rgba(${v},${v},${v},${Math.random() * 0.35})`; g.lineWidth = Math.random() * 1.6; const x = Math.random() * 256, y = Math.random() * 256, a = Math.random() * 0.7 - 0.35, l = 4 + Math.random() * 34; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
    const tex = new CanvasTexture(grain); tex.wrapS = tex.wrapT = RepeatWrapping; tex.repeat.set(2, 2);
    const metal = (o) => new MeshStandardMaterial({ color: 0x7d8594, metalness: 1, roughness: 0.46, roughnessMap: tex, bumpMap: tex, bumpScale: 0.5, envMapIntensity: 1.25, ...o });
    const small = innerWidth < 700; this.count = [K + 10, 34, 34, 34, 34]; this.links = new InstancedMesh(new TubeGeometry(new Stadium(0.235, 0.38), small ? 44 : 72, 0.098, small ? 10 : 16, true), metal({ roughness: 0.4 }), this.count.reduce((a, b) => a + b));
    this.links.frustumCulled = false; this.pitch = 0.655; this.scene.add(this.links);
    // a faceted plumb weight, 8 sides
    const cut = (pts, seg) => { const geo = new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), seg).toNonIndexed(); geo.computeVertexNormals(); return geo; };
    const body = cut([[0.001, -1.16], [0.1, -1.0], [0.5, -0.1], [0.56, 0.34], [0.5, 0.5], [0.29, 0.74], [0.001, 0.76]], 8), collar = cut([[0.2, 0.73], [0.235, 0.77], [0.235, 0.89], [0.2, 0.93], [0.001, 0.93]], 24);
    const cap = this.capGeometry(0.575, 0.565, 0.3, 0.36);
    this.weights = this.list.map((_, i) => {
      const w = new Group(), iron = metal({ color: 0x6c7483, roughness: 0.52, bumpScale: 0.9 }), band = metal({ color: 0x9aa3b4, roughness: 0.25 }), line = new MeshBasicMaterial({ color: 0x000000, toneMapped: false });
      w.add(new Mesh(body, iron), new Mesh(collar, band), new Mesh(cap, line)); w.iron = iron; w.line = line; this.scene.add(w); return w;
    });
    // the level: one thin line of light at the best depth
    this.levelU = { a: { value: 0 }, x: { value: 0.5 } }; this.level = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, toneMapped: false, uniforms: this.levelU, vertexShader: "varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}", fragmentShader: "varying vec2 u;uniform float a;void main(){float y=abs(u.y-.5)*2.,e=smoothstep(0.,.12,u.x)*smoothstep(1.,.88,u.x);float l=exp(-y*70.)*1.+exp(-y*9.)*.13;gl_FragColor=vec4(vec3(1.,.87,.64)*l*e*a,1.);}" })); this.level.position.z = -0.9; this.scene.add(this.level);
    this.dummy = new Object3D(); this.tint = new Color();
  }
  capGeometry(r1, r2, y0, y1) { const p = [], a = (i) => (i / 8) * Math.PI * 2; for (let i = 0; i < 8; i++) { const A = [Math.sin(a(i)) * r1, y0, Math.cos(a(i)) * r1], B = [Math.sin(a(i + 1)) * r1, y0, Math.cos(a(i + 1)) * r1], C = [Math.sin(a(i + 1)) * r2, y1, Math.cos(a(i + 1)) * r2], D = [Math.sin(a(i)) * r2, y1, Math.cos(a(i)) * r2]; p.push(...A, ...B, ...C, ...A, ...C, ...D); } const g = new BufferGeometry(); g.setAttribute("position", new Float32BufferAttribute(p, 3)); return g; }

  /* ---- what the page may ask for ---- */
  set(i, to, jump) { const c = this.list[i]; if (to.depth !== undefined) c.to = to.depth; if (to.drop !== undefined) c.toDrop = to.drop; if (to.warm !== undefined) c.toWarm = to.warm; if (to.gone !== undefined) c.toGone = to.gone; if (jump || still.matches) { c.depth = c.to; c.drop = c.toDrop; c.warm = c.toWarm; c.gone = c.toGone; c.v = 0; } this.wake(); }
  /** Somebody pulls at chain i; the contract holds it. */
  yank(i) { const c = this.list[i]; if (!still.matches) c.jv += 9; c.warm = 1.6; this.wake(); }
  say(word) { if (word === this.nextWord) return; this.nextWord = word; this.wake(); }
  push(e, dx) { const px = e.clientX, py = e.clientY; for (const c of this.list) if (Math.abs(px - c.x) < c.size * 0.9 && py < c.y + c.size * 1.4) c.sv += clamp(dx * 30, -0.5, 0.5); }

  /* ---- layout: blend the two stages nearest to the middle of the window ---- */
  resize() {
    const w = this.w = document.documentElement.clientWidth, h = this.h = innerHeight; this.renderer.setPixelRatio(Math.min(w < 700 ? 1.75 : 1.5, devicePixelRatio || 1) * (this.sharp ?? 1)); this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.skyU.res.value.set(w, h); this.unit = (2 * DIST * Math.tan((FOV * Math.PI) / 360)) / h; this.stages = [...document.querySelectorAll("[data-hang]")]; this.wake();
  }
  stage(el) {
    const r = el.getBoundingClientRect(), d = el.dataset, size = +getComputedStyle(el).getPropertyValue("--size") || 90, x = d.hang === "one" ? Array.from({ length: N }, (_, i) => (i ? r.right + this.w * 0.45 + i * 260 : r.left + r.width / 2)) : Array.from({ length: N }, (_, i) => r.left + (r.width * (i + 0.5)) / N);
    return { x, top: r.top + size * 0.75, bottom: r.bottom - size * 1.15, size, one: d.hang === "one" ? 1 : 0, calm: +(d.calm ?? 0), dim: +(d.dim ?? 0), level: +(d.level ?? 0), word: +(d.word ?? 0), wx: +(d.wx ?? 0.5), wy: +(d.wy ?? 0.5), ww: +(d.ww ?? 0.94), ray: +(d.ray ?? 0.7), hide: +(d.hide ?? 0), veil: +((this.w < 900 && d.veilSmall) || (d.veil ?? 0)) };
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
    const mid = this.gaps.sort((a, b) => a - b)[15]; this.gaps = []; this.sharp = this.sharp ?? 1; if (mid > 21 && this.sharp > 0.75) { this.sharp = Math.max(0.75, this.sharp * 0.8); this.resize(); }
  }
  frame(now) {
    this.pace(now);
    if (document.hidden || this.dead) { this.on = false; return; }
    const quiet = still.matches, dt = quiet ? 0 : Math.min(0.033, (now - this.last) / 1000), ease = (k) => (quiet ? 1 : 1 - Math.exp(-dt * k)); this.last = now; this.time += dt;
    const L = this.where(), t = this.time, u = this.unit; this.mouse.lerp(this.aim, ease(4)); this.calm += (Math.max(this.near === this.stages[0] ? this.toCalm : 0, L.calm) - this.calm) * ease(1.6);
    const moved = scrollY - (this.scrolled ?? scrollY); this.scrolled = scrollY; if (!quiet && moved) this.list.forEach((c, i) => { c.sv += clamp(moved * 0.0016, -0.12, 0.12) * (i % 2 ? 1 : 0.7); }); // the iron feels the page move
    const deepest = Math.max(...this.list.filter((c) => c.toGone < 0.5).map((c) => c.depth), 0);
    for (const c of this.list) { // a heavy thing on a spring: it arrives, overshoots a little, and settles
      if (quiet) { c.depth = c.to; c.drop = c.toDrop; } else { c.v += ((c.to - c.depth) * 70 - c.v * 11) * dt; c.depth += c.v * dt; }
      c.drop += (c.toDrop - c.drop) * ease(5); c.warm += (c.toWarm - c.warm) * ease(3.5); c.gone += (c.toGone - c.gone) * ease(3); c.sv += (-c.sway * 16 - c.sv * 1.5) * dt; c.sway += c.sv * dt; c.jv += (-c.jerk * 420 - c.jv * 16) * dt; c.jerk += c.jv * dt; c.spin += dt * 0.16 + c.sv * dt * 0.5;
    }
    if (this.toHeld !== undefined) this.held += (this.toHeld - this.held) * ease(9);
    const X = (px) => (px - this.w / 2) * u, Y = (py) => (this.h / 2 - py) * u; let n = 0, warmest = null;
    this.list.forEach((c, i) => {
      const size = L.size, s = size * u * 0.9, pitch = this.pitch * s, flat = mix(c.depth, deepest, L.level), hang = mix(L.top, L.bottom, flat / K), one = i ? 0 : L.one;
      const gone = Math.max(c.gone * 0.82, L.hide), y0 = hang + c.jerk * size * 0.9 - (1 - c.drop) * this.h * 1.1 - L.hide * this.h, mid = (L.top + L.bottom) / 2 + size * 0.2; // in the close-up, the link you hold stays in the middle
      const py = mix(y0, mid + (K - this.held) * pitch / u + (pitch / u) * 1.7, one), idle = quiet ? 0 : Math.sin(t * 0.55 + i * 1.9) * 0.012; c.x = L.x[i]; c.y = py; c.size = size;
      const wx = X(c.x), wy = Y(py), ang = c.sway * 0.12 + idle * (1 - one), topY = Y(-size), w = this.weights[i]; const bend = (y) => wx + Math.sin(ang) * Math.max(0, topY - y) * (0.6 + 0.4 * clamp((topY - y) / 10, 0, 1));
      w.position.set(bend(wy), wy, 0); w.scale.setScalar(s); w.rotation.set(0, c.spin, ang); const glow = Math.max(c.warm, L.level) * (1 - one) * (1 - L.hide), far = 1 - gone; w.iron.color.setRGB(0.42 * far, 0.455 * far, 0.515 * far); w.line.color.setRGB(2.1 * glow, 1.75 * glow, 1.15 * glow); w.visible = wy > Y(this.h + size * 3) && wy < Y(-size * 3);
      if (w.visible && (!warmest || glow > warmest.glow)) warmest = { glow, x: w.position.x, y: wy, s };
      for (let j = 0; j < this.count[i]; j++) {
        const ly = wy + 1.17 * s + j * pitch, d = this.dummy, k = K - j, show = ly < topY + size * u * 3 && ly > Y(this.h + size * 2); if (!show) { d.scale.setScalar(0); d.position.set(0, 0, 0); } else { d.position.set(bend(ly), ly, 0); d.rotation.set(0, (j % 2 ? Math.PI / 2 : 0) + 0.42 + Math.sin(c.spin * 0.5 + j * 0.35) * 0.1, ang); d.scale.setScalar(s); }
        d.updateMatrix(); this.links.setMatrixAt(n, d.matrix);
        const up = (1 - 0.5 * smooth((ly - Y(this.h * 0.35)) / (this.h * u * 0.45))) * (1 - 0.86 * L.veil * smooth((ly - Y(L.top - size * 0.3)) / (size * u * 1.6))) * (1 - one * smooth((Y(L.bottom + size * 0.4) - ly) / (size * u * 1.4))); let r = 0.86 * up * far, g = 0.91 * up * far, b = 1.0 * up * far;
        if (one > 0.02) { const held = clamp(1 - Math.abs(k - this.held), 0, 1), known = this.lit >= 0 && k <= this.held && k >= this.lit ? 1 : 0, deep = k > this.held + 0.5 ? 0.22 : 1, hot = Math.max(held, known * 0.72) * one, f = mix(1, deep, one); r = mix(r * f, 3.1, hot); g = mix(g * f, 2.4, hot); b = mix(b * f, 1.35, hot); }
        this.links.setColorAt(n, this.tint.setRGB(r, g, b)); n++;
      }
    });
    this.links.instanceMatrix.needsUpdate = true; if (this.links.instanceColor) this.links.instanceColor.needsUpdate = true;
    if (warmest) { this.warm.position.set(warmest.x + warmest.s * 1.1, warmest.y + warmest.s * 0.2, warmest.s * 1.6); this.warm.intensity = warmest.glow * 26 * warmest.s; this.warm.distance = warmest.s * 8; } if (L.one > 0.5) { this.warm.position.set(X(L.x[0]) + 1, Y((L.top + L.bottom) / 2), 2); this.warm.intensity = 14 * L.one; }
    // the level line, the silk, the word and the sky
    const on = this.best === null ? 0 : 1; this.levelU.a.value += (Math.max(on * (this.calm > 0.3 ? 1 : this.w < 900 ? 0 : 0.5), L.level) * (1 - L.one) * (1 - L.hide) * (1 - L.dim) - this.levelU.a.value) * ease(4); const ly = mix(L.top, L.bottom, mix(this.best ?? deepest, deepest, L.level) / K) - L.size * 0.3, xa = X(L.x[0] - (L.x[1] - L.x[0]) * 0.8), xb = X(L.x[4] + (L.x[1] - L.x[0]) * 0.8); if (L.one < 0.9) { this.level.position.set((xa + xb) / 2, Y(ly), -0.9); this.level.scale.set(xb - xa, 70 * u, 1); }
    const far = (DIST + 4) / DIST; this.bands.position.y = Y(mix(this.h * 0.56, ly, this.calm)) * far; this.silkU.t.value = t; this.silkU.calm.value = this.calm; this.silkU.a.value = 1 - L.dim * 0.75; this.silkU.warm.value = this.calm; this.silkU.m.value.set((this.mouse.x - 0.5) * this.w * u * far, (0.5 - this.mouse.y) * this.h * u * far - this.bands.position.y, quiet ? 0 : 1);
    if (this.nextWord !== this.word) { this.wordIn -= quiet ? 1 : dt * 4; if (this.wordIn <= 0) { this.wordIn = 0; this.word = this.nextWord; this.drawWord(); } } else this.wordIn = quiet ? 1 : Math.min(1, this.wordIn + dt * 0.95 * (L.word > 0.4 ? 1 : 0)); if (L.word < 0.05) this.wordIn = quiet ? 1 : 0;
    const fz = (DIST + 3) / DIST, ww = Math.min(this.w * (this.w < 900 ? 0.94 : L.ww), this.h * 1.75) * u * fz; this.wordMesh.scale.set(ww, ww * 0.3125, 1); this.wordMesh.position.x = X((this.w < 900 ? 0.5 : L.wx) * this.w) * fz; this.wordMesh.position.y = Y((this.w < 900 ? 0.53 : L.wy) * this.h) * fz; this.wordU.k.value = this.wordIn; this.wordU.a.value = L.word * 0.92;
    this.skyU.t.value = t; this.skyU.s.value = scrollY / this.h; this.skyU.dim.value = L.dim * 0.45; this.skyU.ray.value = L.ray;
    this.renderer.render(this.scene, this.camera); this.onFrame?.(this.list, L); if (quiet) { this.on = false; return; } requestAnimationFrame((x) => this.frame(x));
  }
  drawWord() { const c = this.wordCanvas.getContext("2d"), W = 2048, H = 640; c.clearRect(0, 0, W, H); let s = 620; const font = () => { c.font = `500 ${s}px Imbue, "Bodoni MT Condensed", serif`; }; font(); const m = c.measureText(this.word).width; if (m > W - 40) { s *= (W - 40) / m; font(); } c.textAlign = "center"; c.textBaseline = "alphabetic"; c.fillStyle = "#fff"; c.fillText(this.word, W / 2, H / 2 + s * 0.34); this.wordTex.needsUpdate = true; }
}

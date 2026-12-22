/* SPYNX living images. Every art piece gets a small WebGL renderer: depth-map parallax (Depth Anything V2 maps, a slow
   camera drift plus cursor / gyroscope / scroll), a light shimmer, eye glow, and a per-art effect kit (chandelier
   sweep + irregular LEDs, data ribbon flow + beam flicker + hologram glint, crystal glints + chain light + gold dust,
   bit stream + coil sweep + breathing bokeh, cat breathing / head follow / ear twitch).
   Auto mode: any [data-living] container (its <img>, data-living-src, or its CSS background) is picked up; renderers
   are created near the viewport, render only while visible, share one rAF, and are released when far away.
   The hero drives its own two instances through SXLiving.manual() from lab.js.
   ?q=low → CSS Ken Burns only · ?q=off / prefers-reduced-motion / no WebGL → static images. window.SXLiving */
(() => {
  'use strict';
  const qs = new URLSearchParams(location.search);
  const Q = qs.get('q') === 'off' || qs.has('nogl') ? 'off' : qs.get('q') === 'low' ? 'low' : 'high';
  const reduced = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const root = document.documentElement;
  let MODE = reduced || Q === 'off' || qs.get('lv') === '0' ? 'static' : Q === 'low' ? 'kb' : 'gl';   // ?lv=0: living layer off (A/B)
  if (MODE === 'gl') { try { const t = document.createElement('canvas'); if (!(t.getContext('webgl2') || t.getContext('webgl'))) MODE = 'kb'; } catch (e) { MODE = 'kb'; } }
  root.classList.add('lv-' + MODE);
  const fine = !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const DEG = Math.PI / 180;

  /* ───────── art registry (paths are literal so build.py stamps them) ───────── */
  const PLATE_BOX = [0.3725, 0, 0.2634, 0.4557];
  const ART = {
    plate: { depth: '/assets/img/lab/depth/plate.webp?v=ca727831f5', mask: '/assets/img/lab/fx/plate.webp?v=ce684d6ca0', mbox: PLATE_BOX, kit: 'PLATE', foc: 0.42 },
    backdrop: { depth: '/assets/img/lab/depth/backdrop.webp?v=3932935c55', mask: '/assets/img/lab/fx/plate.webp?v=ce684d6ca0', mbox: PLATE_BOX, kit: 'PLATE', foc: 0.42 },
    'hd-lab': { depth: '/assets/img/lab/depth/hd-lab.webp?v=9f025b9004', mask: '/assets/img/lab/fx/plate.webp?v=ce684d6ca0', mbox: [0.2202, -0.5, 0.5799, 2.2404], kit: 'PLATE' },
    rig: { depth: '/assets/img/lab/depth/rig.webp?v=5c5589b4eb', mask: '/assets/img/lab/fx/plate.webp?v=ce684d6ca0', mbox: [0.0261, 0, 0.9478, 1.0448], kit: 'PLATE' },
    scan: { depth: '/assets/img/lab/depth/scan.webp?v=68d20f2878', mask: '/assets/img/lab/fx/scan.webp?v=c31ee4ba1e', kit: 'SCAN', eyes: [[0.2917, 0.4487], [0.4207, 0.4501]], er: 0.03,
      path: [[0.70, 0.30], [0.79, 0.30], [0.86, 0.39], [0.84, 0.53], [0.75, 0.63], [0.64, 0.71], [0.60, 0.81], [0.67, 0.89], [0.79, 0.83], [0.88, 0.70], [0.94, 0.53], [1.0, 0.43]] },
    bind: { depth: '/assets/img/lab/depth/bind.webp?v=4597f09618', mask: '/assets/img/lab/fx/bind.webp?v=ae3df5d31c', kit: 'BIND', eyes: [[0.409, 0.2615], [0.4607, 0.2737]], er: 0.016,
      path: [[0.423, 0.755], [0.44, 0.81], [0.48, 0.848], [0.53, 0.845], [0.565, 0.80], [0.60, 0.765], [0.64, 0.748], [0.665, 0.752]] },
    seed: { depth: '/assets/img/lab/depth/seed.webp?v=56a520673e', mask: '/assets/img/lab/fx/seed.webp?v=f34deb0a4c', kit: 'SEED', path: [[0.5, 0.13], [0.5, 0.69], [0.503, 1.02]] },
    'hd-scan': { depth: '/assets/img/lab/depth/hd-scan.webp?v=ceea96a45b', eyes: [[0.2917, 0.6107], [0.4207, 0.6139]], er: 0.07 },
    'hd-bind': { depth: '/assets/img/lab/depth/hd-bind.webp?v=69fdf03cbf', eyes: [[0.409, 0.1852], [0.4607, 0.213]], er: 0.036 },
    'hd-seed': { depth: '/assets/img/lab/depth/hd-seed.webp?v=72e6dbc7a3' },
    cat: { depth: '/assets/img/lab/depth/cat.webp?v=41871ea3df', kit: 'CAT', alpha: true, eyes: [[0.6322, 0.1936], [0.8736, 0.203]], er: 0.012, foc: 0.5 },
    portrait: { depth: '/assets/img/lab/depth/portrait.webp?v=d12c20655e', eyes: [[0.5548, 0.2758], [0.655, 0.2826]], er: 0.012 },
    avatar: { depth: '/assets/img/lab/depth/avatar.webp?v=5741a6da89', eyes: [[0.4915, 0.6058], [0.7842, 0.6316]], er: 0.045 },
  };
  const keyOf = (url) => { const m = /\/lab\/(plate|backdrop|scan|bind|seed|cat|portrait|rig|avatar|hd-(?:lab|scan|bind|seed))(?:-\d+)?\.(?:avif|webp|jpe?g|png)/.exec(url || ''); return m ? m[1] : null; };

  /* ───────── shaders ───────── */
  const VS = 'attribute vec2 p;varying vec2 vUv;void main(){vUv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}';
  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uImg, uDep;
uniform vec4 uMap; uniform vec2 uPar; uniform float uFoc, uT, uAsp, uGain, uSeed; uniform vec2 uTx;
#ifdef MASK
uniform sampler2D uMsk; uniform vec4 uMBox;
#endif
#ifdef GLOW
uniform vec4 uEye[2];
#endif
#ifdef PATH
uniform vec2 uPa[12]; uniform float uPaN, uPaL;
#endif
#ifdef KIT_CAT
uniform vec4 uW;
#endif
float h21(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y); }
float sq(float v){ return v * v; }
float lum(vec3 c){ return dot(c, vec3(.299, .587, .114)); }
vec2 rot(vec2 p, vec2 c, float a){ p -= c; float s = sin(a), k = cos(a); return c + vec2(k * p.x - s * p.y, s * p.x + k * p.y); }
#ifdef PATH
vec4 path(vec2 p){
  vec2 q = p * vec2(uAsp, 1.);
  float best = 1e9, sb = 0., acc = 0.; vec2 tb = vec2(1., 0.);
  for (int i = 0; i < 11; i++) {
    if (float(i) >= uPaN - 1.) break;
    vec2 a = uPa[i] * vec2(uAsp, 1.), b = uPa[i + 1] * vec2(uAsp, 1.), ab = b - a;
    float L = length(ab), t = clamp(dot(q - a, ab) / (L * L), 0., 1.);
    float d = length(q - a - ab * t);
    if (d < best) { best = d; sb = acc + t * L; tb = ab / L; }
    acc += L;
  }
  return vec4(sb / uPaL, best, tb);
}
#endif
void main(){
  vec2 iuv = uMap.xy + vUv * uMap.zw;
#ifdef KIT_CAT
  // inverse warps in pixel-proportional space: breathing, head follow, ear twitches
  vec2 q = iuv * vec2(uAsp, 1.);
  vec2 cc = vec2(.60 * uAsp, .50);
  float wc = 1. - smoothstep(.5, 1., length((q - cc) / vec2(.25 * uAsp, .17)));
  q = cc + (q - cc) / (1. + uW.w * .011 * wc);
  q.y += uW.w * .0026 * (1. - smoothstep(.30, .47, iuv.y));
  float wh = (1. - smoothstep(.85, 1.3, length((q - vec2(.67 * uAsp, .15)) / vec2(.40 * uAsp, .2)))) * (1. - smoothstep(.275, .37, iuv.y));
  q = rot(q, vec2(.68 * uAsp, .315), -uW.x * wh);
  float wl = 1. - smoothstep(.5, 1., length((q - vec2(.395 * uAsp, .07)) / vec2(.095 * uAsp, .095)));
  q = rot(q, vec2(.445 * uAsp, .15), -uW.y * wl);
  float wr = 1. - smoothstep(.5, 1., length((q - vec2(.91 * uAsp, .075)) / vec2(.09 * uAsp, .095)));
  q = rot(q, vec2(.86 * uAsp, .15), -uW.z * wr);
  iuv = q / vec2(uAsp, 1.);
#endif
  // depth parallax, two steps so edges do not tear
  float d = texture2D(uDep, iuv).r;
  vec2 puv = iuv + uPar * (d - uFoc);
  d = texture2D(uDep, puv).r;
  vec2 raw = iuv + uPar * (d - uFoc);
  puv = clamp(raw, vec2(0.), vec2(1.));
  vec4 c = texture2D(uImg, puv);
#ifdef ALPHA
  // a cutout: nothing outside the image (clamp-to-edge would smear the ear tips and tail)
  vec2 ob = step(vec2(0.), raw) * step(raw, vec2(1.));
  c *= ob.x * ob.y;
#endif
  vec3 col = c.rgb; float al = c.a;
  float g = uGain;
#ifdef SHIM
  {
    // slow light sweep over the bright parts
    float ph = fract(uT / 8.5 + uSeed);
    float x = dot(puv - .5, vec2(.92, .39));
    float band = exp(-sq((x - (-1. + ph * 3.4)) / .10));
    float m = smoothstep(.42, .95, lum(col) / max(al, .02));
    col += vec3(1., .9, .74) * band * m * .2 * g * al;
  }
#endif
#ifdef KIT_PLATE
  {
    vec2 mu = (puv - uMBox.xy) / uMBox.zw;
    if (mu.x > 0. && mu.x < 1. && mu.y > 0. && mu.y < 1.) {
      vec4 m = texture2D(uMsk, mu);
      // specular sweep across the gold plates
      float ph = fract(uT / 5.6 + uSeed);
      float x = dot(mu - .5, vec2(.91, .41));
      float cen = -.95 + ph * 2.7;
      float band = exp(-sq((x - cen) / .06)) + .4 * exp(-sq((x - cen + .14) / .025));
      col += vec3(1., .85, .58) * m.r * band * .55 * g;
      // cyan LEDs, each on its own irregular rhythm with short dropouts
      vec2 id = floor(mu * vec2(12., 7.));
      float r = h21(id + 7.);
      float on = .66 + .34 * sin(uT * (1.3 + r * 3.9) + r * 40.);
      on *= mix(1., .12, step(.8, vn(vec2(uT * (.55 + r * 1.6), r * 50.))));
      float k = m.b * g;
      col = col * (1. - k * (1. - on) * .6) + vec3(.32, .9, 1.) * k * max(on - .6, 0.) * .55;
    }
  }
#endif
#ifdef KIT_SCAN
  {
    vec4 m = texture2D(uMsk, puv);
    if (m.r > .01) {
      // the public-key ribbon streams along its curve: flow-mapped glyphs, a running pulse, twinkling bits
      vec4 pa = path(puv);
      vec2 tg = pa.zw / vec2(uAsp, 1.);
      float f1 = fract(uT * .16), f2 = fract(uT * .16 + .5);
      vec3 a1 = texture2D(uImg, clamp(puv - tg * .02 * f1, 0., 1.)).rgb, a2 = texture2D(uImg, clamp(puv - tg * .02 * f2, 0., 1.)).rgb;
      vec3 fl = a1 * (1. - abs(2. * f1 - 1.)) + a2 * (1. - abs(2. * f2 - 1.));
      col = mix(col, fl, m.r * .85 * g);
      float pk = exp(-sq((fract(pa.x * 2. - uT * .1) - .5) / .045));
      float tw = step(.84, h21(floor(puv * vec2(360., 200.)) + floor(uT * 7.)));
      col += vec3(.36, .93, 1.) * m.r * (pk * 1.0 + tw * .2) * g;
    }
    // eye beams flicker, with rare dropouts
    float fk = .84 + .28 * vn(vec2(uT * 11., 2.)) - .36 * step(.9, vn(vec2(uT * 2.3, 9.)));
    col *= 1. + m.g * (fk - 1.) * g;
    col += vec3(.3, .9, 1.) * m.g * max(fk - .9, 0.) * .7 * g;
    // hologram card: a glint crossing it and faint scan lines
    float cx = dot(puv - vec2(.6, .33), vec2(.86, -.51));
    float cb = exp(-sq((cx - (-.22 + fract(uT / 4.4) * .8)) / .022));
    col += vec3(.5, .95, 1.) * m.b * (cb * .55 + .05 * (.5 + .5 * sin(puv.y * 1500. - uT * 9.))) * g;
  }
#endif
#ifdef KIT_BIND
  {
    vec4 m = texture2D(uMsk, puv);
    if (m.b > .02) {
      // crystal key facets catch a turning light
      float e = uTx.x * 1.6;
      float gx = lum(texture2D(uImg, puv + vec2(e, 0.)).rgb) - lum(texture2D(uImg, puv - vec2(e, 0.)).rgb);
      float gy = lum(texture2D(uImg, puv + vec2(0., e * uAsp)).rgb) - lum(texture2D(uImg, puv - vec2(0., e * uAsp)).rgb);
      vec3 n = normalize(vec3(-gx * 7., -gy * 7., 1.));
      float a = uT * .85;
      vec3 Ld = normalize(vec3(cos(a), sin(a * 1.27), .55));
      float sp = pow(max(dot(n, Ld), 0.), 30.);
      col += vec3(1., .84, 1.) * sp * m.b * 1.7 * g;
    }
    // light runs down the chain into the wallet
    float ph = fract(uT / 3.6) * 1.32;
    if (m.r > .01) { vec4 pa = path(puv); col += vec3(1., .86, .5) * m.r * (exp(-sq((pa.x - ph) / .045)) * 2.4 + .12) * g; }
    float arr = smoothstep(.97, 1.04, ph) * (1. - smoothstep(1.07, 1.32, ph));
    col += vec3(.45, .95, 1.) * m.g * arr * .6 * g;
    // gold dust drifting up through the light
    for (int k = 0; k < 2; k++) {
      float fk = float(k);
      vec2 gp = vec2(puv.x * uAsp, puv.y) * (52. + fk * 38.) + vec2(sin(uT * .21 + fk * 2.) * .6, uT * (.32 + fk * .18));
      vec2 id = floor(gp), f = fract(gp) - .5;
      float h = h21(id + fk * 31.);
      vec2 o = (vec2(h21(id + 4.2), h21(id + 8.9)) - .5) * .6;
      float dd = length(f - o);
      float tw = .5 + .5 * sin(uT * (1.5 + h * 3.) + h * 20.);
      col += vec3(1., .78, .42) * step(.9, h) * (1. - smoothstep(0., .13, dd)) * tw * (1. - smoothstep(.5, .85, puv.y)) * .6 * g;
    }
  }
#endif
#ifdef KIT_SEED
  {
    vec4 m = texture2D(uMsk, puv);
    // the bit stream pours down the tube: falling particles locked to the stream
    vec4 pa = path(puv);
    float wdt = mix(.011, .032, smoothstep(.62, 1., pa.x));
    if (pa.y < wdt * 1.7) {
      float lat = (puv.x - (.5 + .003 * smoothstep(.69, 1.02, puv.y))) * uAsp;
      float pp = 0.;
      for (int k = 0; k < 2; k++) {
        float fk = float(k);
        vec2 gp = vec2(lat / wdt * (2.2 + fk), pa.x * (64. + fk * 40.) - uT * (7. + fk * 4.));
        vec2 id = floor(gp), f = fract(gp) - .5;
        float h = h21(id + fk * 13.);
        vec2 o = (vec2(h21(id + 1.3), h21(id + 5.1)) - .5) * .62;
        pp += step(.5, h) * (1. - smoothstep(0., .22, length((f - o) * vec2(1., .8)))) * (.6 + .4 * sin(uT * 9. + h * 50.));
      }
      float fade = smoothstep(.1, .2, pa.x) * (1. - smoothstep(wdt * 1.05, wdt * 1.7, abs(lat)));
      col += vec3(.34, .95, 1.) * pp * fade * .85 * g;
    }
    col += vec3(.3, .9, 1.) * m.r * step(.8, h21(floor(puv * vec2(420., 240.)) + floor(uT * 9.))) * .35 * g;
    // a specular sweep runs over the copper coils
    float x = dot(puv - .5, vec2(.96, -.28));
    col += vec3(1., .82, .58) * m.g * exp(-sq((x - (-1. + fract(uT / 6.2) * 2.8)) / .055)) * .6 * g;
    // the bokeh breathes
    col *= 1. + m.b * .45 * sin(uT * .7 + vn(puv * 4.) * 6.28) * g;
  }
#endif
#ifdef GLOW
  for (int i = 0; i < 2; i++) {
    vec4 e = uEye[i];
    vec2 dd = (puv - e.xy) * vec2(uAsp, 1.) / e.z;
    float r2 = dot(dd, dd);
    float pul = .5 + .5 * sin(uT * 1.7 + e.w); pul *= pul;
    col += vec3(.52, .78, 1.) * (exp(-r2 * 1.1) * .32 + exp(-r2 * 7.) * .42) * (.3 + .7 * pul) * g * al;
  }
#endif
  gl_FragColor = vec4(min(col, vec3(al)), al);
}`;

  /* ───────── image + texture cache ───────── */
  const imgCache = new Map();
  function loadImg(src) {
    if (!imgCache.has(src)) imgCache.set(src, new Promise((res, rej) => { const i = new Image(); i.decoding = 'async'; i.onload = () => res(i); i.onerror = rej; i.src = src; }));
    return imgCache.get(src);
  }
  const imgReady = (img) => (img.complete && img.naturalWidth ? Promise.resolve(img) : new Promise((res, rej) => { img.addEventListener('load', () => res(img), { once: true }); img.addEventListener('error', rej, { once: true }); }));

  /* ───────── pointer / gyro (shared, smoothed in the loop) ───────── */
  const P = { tx: 0, ty: 0, x: 0, y: 0, g0: null };
  if (MODE === 'gl') {
    if (fine) addEventListener('mousemove', (e) => { P.tx = clamp(e.clientX / innerWidth * 2 - 1, -1, 1); P.ty = clamp(e.clientY / innerHeight * 2 - 1, -1, 1); }, { passive: true });
    else if ('DeviceOrientationEvent' in window && typeof DeviceOrientationEvent.requestPermission !== 'function') {
      addEventListener('deviceorientation', (e) => {
        if (e.gamma == null || e.beta == null) return;
        if (!P.g0) P.g0 = [e.gamma, e.beta];
        P.tx = clamp((e.gamma - P.g0[0]) / 20, -1, 1); P.ty = clamp((e.beta - P.g0[1]) / 24, -1, 1);
      }, { passive: true });
    }
  }

  function parsePos(s) {
    const w = String(s || '50% 50%').trim().split(/\s+/);
    const one = (v, ax) => { if (v == null) return .5; if (v === 'center') return .5; if (v === 'left' || v === 'top') return 0; if (v === 'right' || v === 'bottom') return 1; const n = parseFloat(v); return v.endsWith('%') ? n / 100 : .5; };
    let x = w[0], y = w[1];
    if (x === 'top' || x === 'bottom') { const t = x; x = y; y = t; }
    return [one(x, 0), one(y == null ? 'center' : y, 1)];
  }
  const bgUrl = (el) => { const m = /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(el).backgroundImage || ''); return m ? m[1] : null; };

  /* ───────── one living image ───────── */
  let live = 0;
  const MAX_LIVE = 7;
  class Inst {
    constructor(el, o) {
      this.el = el; this.o = o || {}; this.manual = !!this.o.manual;
      this.cv = null; this.gl = null; this.ready = false; this.vis = false; this.near = false; this.dead = false;
      this.seed = Math.random(); this.t0 = 0; this.map = [0, 0, 1, 1]; this.bw = 0; this.bh = 0; this.iw = 1; this.ih = 1;
      this.par = [0, 0]; this.uvpx = [0, 0]; this.src = null; this.key = null; this.gen = 0; this.lastDraw = 0;
    }
    source() {
      const o = this.o, el = this.el;
      if (o.img) return { img: o.img, src: o.img.currentSrc || o.img.src };
      const img = el.querySelector(':scope > img, :scope > picture > img');
      if (img) return { img, src: img.currentSrc || img.src };
      if (el.dataset.livingSrc) return { src: el.dataset.livingSrc };
      const u = bgUrl(el); return u ? { src: u } : null;
    }
    async ensure() {
      if (this.gl || this.dead || this.busy) return;
      if (live >= MAX_LIVE && !this.manual) return;
      const s = this.source(); if (!s) return;
      const key = this.o.key || this.el.dataset.living || keyOf(s.src);
      const a = ART[key] || ART[keyOf(s.src)]; if (!a) return;
      this.busy = true;
      try { await this.build(a, s); } catch (e) { this.release(); console.warn('living image off:', e && e.message); }
      this.busy = false;
    }
    async build(a, s) {
      const gen = ++this.gen;
      const [im, dep, msk] = await Promise.all([s.img ? imgReady(s.img) : loadImg(s.src), loadImg(a.depth), a.mask ? loadImg(a.mask) : null]);
      if (gen !== this.gen || this.dead) return;
      if (!this.gl) {
        const cv = this.cv = document.createElement('canvas');
        cv.className = 'lv' + (this.o.cls ? ' ' + this.o.cls : ''); cv.setAttribute('aria-hidden', 'true');
        const opt = { alpha: !!a.alpha, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', preserveDrawingBuffer: false };
        let gl = null, v2 = false;
        try { gl = cv.getContext('webgl2', opt); v2 = !!gl; if (!gl) gl = cv.getContext('webgl', opt); } catch (e) { gl = null; }
        if (!gl) throw new Error('no webgl');
        this.gl = gl; this.v2 = v2; live++;
        cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.release(); }, false);
        const ref = this.o.after || (s.img ? (s.img.parentNode === this.el ? s.img : s.img.closest('picture')) : null);
        if (ref && ref.parentNode === this.el) ref.after(cv); else this.el.insertBefore(cv, this.el.firstChild);
      }
      this.key = s.img ? (s.img.currentSrc || s.img.src) : s.src; this.art = a; this.iw = im.naturalWidth || im.width; this.ih = im.naturalHeight || im.height;
      this.prog(a);
      const gl = this.gl;
      this.tImg = this.tex(im, 0, !!a.alpha, this.tImg);
      this.tDep = this.tex(dep, 1, false, this.tDep);
      if (msk) this.tMsk = this.tex(msk, 2, false, this.tMsk);
      gl.useProgram(this.pr);
      const U = this.U;
      gl.uniform1i(U.uImg, 0); gl.uniform1i(U.uDep, 1); if (U.uMsk) gl.uniform1i(U.uMsk, 2);
      gl.uniform1f(U.uFoc, a.foc != null ? a.foc : 0.45); gl.uniform1f(U.uAsp, this.iw / this.ih); gl.uniform1f(U.uSeed, this.seed);
      gl.uniform2f(U.uTx, 1 / this.iw, 1 / this.ih);
      if (U.uMBox) gl.uniform4fv(U.uMBox, a.mbox || [0, 0, 1, 1]);
      if (U.uPa && a.path) {
        const pts = new Float32Array(24); let L = 0; const A = this.iw / this.ih;
        a.path.forEach((p, i) => { pts[i * 2] = p[0]; pts[i * 2 + 1] = p[1]; if (i) L += Math.hypot((p[0] - a.path[i - 1][0]) * A, p[1] - a.path[i - 1][1]); });
        gl.uniform2fv(U.uPa, pts); gl.uniform1f(U.uPaN, a.path.length); gl.uniform1f(U.uPaL, L);
      }
      if (U.uEye && a.eyes && this.o.eyes !== false) gl.uniform4fv(U.uEye, [a.eyes[0][0], a.eyes[0][1], a.er || .02, 0, a.eyes[1][0], a.eyes[1][1], a.er || .02, 2.1]);
      this.t0 = performance.now(); this.ready = true; this.shown = false;
      this.layout();
      if (!this.manual) schedule();
    }
    prog(a) {
      const gl = this.gl;
      const defs = ['SHIM'];
      if (a.mask) defs.push('MASK');
      if (a.kit) defs.push('KIT_' + a.kit);
      if (a.alpha) defs.push('ALPHA');
      if (a.path) defs.push('PATH');
      if (a.eyes && this.o.eyes !== false) defs.push('GLOW');
      const sig = defs.join(',');
      if (this.sig === sig) return;
      this.sig = sig;
      const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, defs.map((d) => '#define ' + d).join('\n') + '\n' + FS));
      gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      if (this.pr) gl.deleteProgram(this.pr);
      this.pr = pr; gl.useProgram(pr);
      this.U = {};
      ['uImg', 'uDep', 'uMsk', 'uMap', 'uPar', 'uFoc', 'uT', 'uAsp', 'uGain', 'uSeed', 'uTx', 'uMBox', 'uEye', 'uPa', 'uPaN', 'uPaL', 'uW'].forEach((n) => { this.U[n] = gl.getUniformLocation(pr, n); });
      if (!this.vb) {
        this.vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      }
    }
    tex(src, unit, premul, old) {
      const gl = this.gl;
      const t = old || gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premul);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (this.v2 && unit === 0) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
      else gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      return t;
    }
    // canvas size + image-uv mapping (cover / contain from the <img> or the CSS background, or set by the owner)
    layout() {
      if (!this.ready) return;
      const el = this.cv, r = el.getBoundingClientRect();
      const bw = el.offsetWidth || r.width, bh = el.offsetHeight || r.height;
      if (!bw || !bh) return;
      this.bw = bw; this.bh = bh;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pr = Math.max(.35, Math.min(dpr, this.o.maxDpr || 1.5) * (this.manual ? 1 : L.scale) * (this.o.res || 1));
      const w = Math.max(2, Math.round(bw * pr)), h = Math.max(2, Math.round(bh * pr));
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      this.gl.viewport(0, 0, w, h);
      if (this.o.map) { this.map = this.o.map; }
      else {
        const s = this.source(); let fit = 'cover', pos = [.5, .5];
        if (s && s.img) { const cs = getComputedStyle(s.img); fit = cs.objectFit === 'contain' ? 'contain' : cs.objectFit === 'cover' ? 'cover' : 'fill'; pos = parsePos(cs.objectPosition); }
        else { const cs = getComputedStyle(this.el); fit = /contain/.test(cs.backgroundSize) ? 'contain' : 'cover'; pos = parsePos(cs.backgroundPosition); }
        if (this.art.alpha || fit === 'fill') this.map = [0, 0, 1, 1];
        else {
          const sc = fit === 'contain' ? Math.min(bw / this.iw, bh / this.ih) : Math.max(bw / this.iw, bh / this.ih);
          const os = 1 / (1 + 2 * (this.o.over != null ? this.o.over : 0.028));
          const vw = bw / sc / this.iw * os, vh = bh / sc / this.ih * os;
          this.map = [(1 - vw) * pos[0], (1 - vh) * pos[1], vw, vh];
        }
      }
      this.uvpx = [this.map[2] / bw, this.map[3] / bh];
      this.amp = this.o.amp != null ? this.o.amp : clamp(Math.min(bw, bh) * 0.026, 3, 18);
    }
    // camera offset in css px (drift + pointer + scroll), or set by the owner
    draw(now, ext) {
      if (!this.ready || !this.gl) return;
      const gl = this.gl, U = this.U, t = (now - this.t0) / 1000;
      const ramp = clamp(t / 1.4, 0, 1), e = ramp * ramp * (3 - 2 * ramp);
      let ox, oy;
      if (ext && ext.par) { ox = ext.par[0]; oy = ext.par[1]; }
      else {
        const ph = this.seed * 6.28, a = this.amp;
        ox = (Math.sin(t * .21 + ph) * .55 + Math.sin(t * .113 + ph * 2) * .3) * a * .5 + P.x * a * .9;
        oy = (Math.cos(t * .17 + ph) * .5) * a * .35 + P.y * a * .5;
        if (this.o.scroll !== false) { const r = this.el.getBoundingClientRect(); oy += clamp((r.top + r.height / 2 - innerHeight / 2) / innerHeight, -1, 1) * a * .7; }
      }
      gl.useProgram(this.pr);
      gl.uniform4fv(U.uMap, this.map);
      gl.uniform2f(U.uPar, ox * e * this.uvpx[0], oy * e * this.uvpx[1]);
      gl.uniform1f(U.uT, t + this.seed * 40); gl.uniform1f(U.uGain, e * (this.o.gain != null ? this.o.gain : 1));
      if (U.uW) { const w = (ext && ext.warp) || [0, 0, 0, Math.sin(t * 1.36)]; gl.uniform4f(U.uW, w[0], w[1], w[2], w[3] * e); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.lastDraw = now;
      if (!this.shown) { this.shown = true; this.el.classList.add('lv-on'); }
    }
    release() {
      this.ready = false; this.gen++;
      if (this.gl) { live = Math.max(0, live - 1); const x = this.gl.getExtension('WEBGL_lose_context'); try { if (x) x.loseContext(); } catch (e) {} }
      this.gl = null; this.pr = null; this.vb = null; this.tImg = this.tDep = this.tMsk = null; this.sig = null;
      if (this.cv) { this.cv.remove(); this.cv = null; }
      this.el.classList.remove('lv-on'); this.shown = false;
    }
    async swap() {
      // the image changed (pane switch, panel art): rebuild on the same context
      const s = this.source(); if (!s || !this.gl || s.src === this.key) return;
      const a = ART[this.el.dataset.living] || ART[keyOf(s.src)]; if (!a) { this.release(); return; }
      this.busy = true;
      try { await this.build(a, s); } catch (e) { this.release(); }
      this.busy = false;
    }
  }

  /* ───────── scheduler: one rAF, visible instances only, resolution governor ───────── */
  const L = { MODE, scale: 1, list: [], fps: 0, keep: qs.get('gov') === '0' };
  let raf = 0, last = 0, fr = 0, ft = 0, frame = 0, slow = 0, good = 0;
  function loop(now) {
    raf = 0;
    if (document.hidden || MODE !== 'gl') return;
    const dt = last ? Math.min(100, now - last) : 16; last = now; frame++;
    const k = 1 - Math.pow(1 - .06, dt / 16.7);
    P.x += (P.tx - P.x) * k; P.y += (P.ty - P.y) * k;
    let any = false;
    for (const i of L.list) {
      if (i.manual || !i.vis || !i.ready) continue;
      any = true;
      if (i.o.fps === 30 && frame & 1) continue;
      i.draw(now);
    }
    if (any) {
      fr++; ft += dt;
      if (ft > 2000) {
        const fps = fr * 1000 / ft; L.fps = Math.round(fps); fr = 0; ft = 0;
        if (now < 4000) { /* page load rush: no verdict yet */ }
        else if (fps < 45) {
          slow++; good = 0;
          if (L.scale > .55) { L.scale = Math.max(.5, L.scale * .8); L.list.forEach((i) => i.layout()); }
          else if (fps < 20 && slow > 5 && !L.keep) { off(); return; }
        } else { slow = 0; if (fps >= 57 && L.scale < 1 && ++good >= 3) { good = 0; L.scale = Math.min(1, L.scale / .8); L.list.forEach((i) => i.layout()); } }
      }
      raf = requestAnimationFrame(loop);
    } else { last = 0; fr = 0; ft = 0; }
  }
  function schedule() { if (!raf && MODE === 'gl') raf = requestAnimationFrame(loop); }
  function off() {
    MODE = L.MODE = 'kb'; root.classList.remove('lv-gl'); root.classList.add('lv-kb');
    L.list.forEach((i) => { if (!i.manual) i.release(); });
  }

  let ioNear = null, ioVis = null;
  function watch(i) {
    ioNear.observe(i.el); ioVis.observe(i.el);
  }
  function setup() {
    if (MODE !== 'gl' || !('IntersectionObserver' in window)) return;
    const byEl = new Map();
    ioNear = new IntersectionObserver((es) => es.forEach((e) => {
      const i = byEl.get(e.target); if (!i) return;
      i.near = e.isIntersecting;
      clearTimeout(i.rt);
      if (i.near) i.ensure();
      else i.rt = setTimeout(() => { if (!i.near) i.release(); }, 4000);
    }), { rootMargin: '110% 0px 110% 0px' });
    ioVis = new IntersectionObserver((es) => es.forEach((e) => {
      const i = byEl.get(e.target); if (!i) return;
      i.vis = e.isIntersecting;
      if (i.vis) { if (!i.gl) i.ensure(); schedule(); }
    }), { rootMargin: '0px' });
    document.querySelectorAll('[data-living]').forEach((el) => {
      const o = {};
      if (el.classList.contains('bgfx')) Object.assign(o, { maxDpr: .5, fps: 30, scroll: false, amp: 14, over: .04 });
      if (el.matches('.ch__media, .qd__a, .qd__b')) Object.assign(o, { maxDpr: 1.25 });
      if (el.matches('.cr__av')) Object.assign(o, { maxDpr: 2, amp: 2.2, scroll: false });
      if (el.matches('.tk__cat')) Object.assign(o, { maxDpr: 2, amp: 4 });
      const i = new Inst(el, o);
      L.list.push(i); byEl.set(el, i); watch(i);
      const img = el.querySelector(':scope > img, :scope > picture > img');
      if (img) img.addEventListener('load', () => { if (i.gl) i.swap(); else if (i.near) i.ensure(); });
    });
    // CSS-driven art (terminal pane header): follow body[data-pane]
    const bgEls = L.list.filter((i) => !i.el.querySelector('img') && !i.el.dataset.livingSrc);
    if (bgEls.length && 'MutationObserver' in window) new MutationObserver(() => bgEls.forEach((i) => { if (i.gl) i.swap(); else if (i.near) i.ensure(); })).observe(document.body, { attributes: true, attributeFilter: ['data-pane'] });
    let rt = 0;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => L.list.forEach((i) => i.layout()), 120); });
    if ('ResizeObserver' in window) { const ro = new ResizeObserver((es) => es.forEach((e) => { const i = byEl.get(e.target); if (i) i.layout(); })); L.list.forEach((i) => ro.observe(i.el)); }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = 0; schedule(); } });
  }

  L.manual = (el, o) => {
    if (MODE !== 'gl') return null;
    const i = new Inst(el, Object.assign({ manual: true }, o));
    L.list.push(i); i.ensure();
    return i;
  };
  L.pointer = P;
  L.stats = () => ({ mode: MODE, scale: L.scale, fps: L.fps, live, on: L.list.filter((i) => i.shown).length });
  window.SXLiving = L;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup); else setup();
})();

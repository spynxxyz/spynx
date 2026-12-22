/* SPYNX lab (home hero + scroll story visuals). Stage geometry (the cat stands on the pedestal at ~40 % of the viewport
   height, ears clear of the chandelier cables), parallax by mouse / drag with inertia / gyroscope, a WebGL layer for
   light shafts, back fog, dust and cable pulses (half resolution, paused off-screen, fps governor, ?q=low|off), eye
   pulse + blink, hotspot leader lines, the power-up entrance (once per session, skippable, none with reduced motion),
   the Q-Day dolly, chapter parallax and the cryostat roadmap. window.SXLab */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$;
  const lab = $('[data-lab]');
  const root = document.documentElement;
  root.classList.toggle('has-fine', !!SX.fine);
  const qs = new URLSearchParams(location.search);
  const Q = qs.get('q') === 'off' || qs.has('nogl') ? 'off' : qs.get('q') === 'low' ? 'low' : 'high';
  const reduced = SX.reduced;
  const mob = () => innerWidth <= 760;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const DEG = Math.PI / 180;
  const PA = 5504 / 3072, CAT = 0.33, PED = 0.776;
  const RODS = [0.411, 0.452, 0.494, 0.541, 0.589];

  /* ───────── WebGL: light shafts, back fog, dust, cable pulses ───────── */
  const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes; uniform vec4 uSt; uniform float uT, uB, uQ; uniform vec4 uP[4];
float h21(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 4; i++) { if (float(i) > 1. + uQ * 2.) break; v += a * vn(p); p = p * 2.07 + vec2(3.1, 1.7); a *= .5; } return v; }
void main(){
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 st = (fc - uSt.xy) / uSt.zw;
  float A = uSt.z / uSt.w, y = st.y, cx = (st.x - .5) * A;
  vec3 c = vec3(0.); float a = 0.;
  // light shafts from the chandelier underside down to the pedestal
  float hw = mix(.20, .33, clamp((y - .30) / .48, 0., 1.));
  float beam = 1. - smoothstep(hw * .42, hw, abs(cx));
  float vm = smoothstep(.27, .44, y) * (1. - smoothstep(.70, .90, y));
  float ang = atan(cx, y + .65);
  float r1 = fbm(vec2(ang * 10., uT * .045));
  float r2 = vn(vec2(ang * 27. + 4., uT * .09));
  float rays = smoothstep(.32, .82, r1 * .75 + r2 * .35);
  float shaft = beam * vm * (.22 + rays) * (1. - .45 * smoothstep(.5, .86, y));
  c += vec3(1., .71, .36) * shaft * .2;
  // back fog, lower half, denser at the sides, warm inside the beam
  float fy = smoothstep(.50, .80, y);
  vec2 fp = vec2(cx * 2.4 + uT * .021, y * 3.4);
  float w = fbm(fp * .8 + vec2(0., uT * .013));
  float f = fbm(fp + vec2(w * 1.3, w * .4));
  float side = .42 + .58 * smoothstep(.10, .55, abs(cx));
  float fog = smoothstep(.40, .84, f) * fy * side;
  c += mix(vec3(.40, .45, .56), vec3(1., .74, .42), beam * .6) * fog * .24;
  a += fog * .09;
  // dust motes drifting in the beam
  if (uQ > .5) {
    float du = 0.;
    for (int k = 0; k < 2; k++) {
      float fk = float(k);
      vec2 q = vec2(cx, y) * (34. + fk * 26.) + vec2(sin(uT * .13 + fk) * .8, uT * (.10 + fk * .06));
      vec2 id = floor(q), fq = fract(q) - .5;
      float h = h21(id + fk * 17.);
      vec2 o = vec2(h21(id + 3.7), h21(id + 9.1)) - .5;
      float d = length(fq - o * .7);
      float tw = .5 + .5 * sin(uT * (1.2 + h * 2.5) + h * 30.);
      du += step(.86, h) * smoothstep(.10 - fk * .025, 0., d) * tw;
    }
    c += vec3(1., .86, .62) * du * beam * vm * .75;
  }
  // cyan pulses running down the chandelier cables
  for (int i = 0; i < 4; i++) {
    vec4 p = uP[i];
    if (p.w > 0.) {
      float py = mix(.035, .405, p.z);
      vec2 d = vec2((st.x - p.x) * A, y - py);
      float core = exp(-(d.x * d.x) * 9000. - (d.y * d.y) * 2600.);
      float tail = exp(-(d.x * d.x) * 16000.) * step(d.y, 0.) * exp(d.y * 26.);
      c += vec3(.36, .90, .97) * (core * 1.5 + tail * .5) * p.w;
    }
  }
  gl_FragColor = vec4(c * uB, a * uB);
}`;

  const fx = (() => {
    const cv = lab && $('[data-lab-fx]', lab);
    let gl = null, U = {}, ok = false, on = false, scale = 1, q = Q === 'low' ? 0 : 1, boot = 1, bw = 0, bh = 0;
    const P = new Float32Array(16), pulses = [];
    let nextPulse = 0;
    function init() {
      if (!cv || Q === 'off') return false;
      try { gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' }); } catch (e) { gl = null; }
      if (!gl) return false;
      const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      try {
        const pr = gl.createProgram();
        gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
        gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
        gl.useProgram(pr);
        ['uRes', 'uSt', 'uT', 'uB', 'uQ', 'uP'].forEach((n) => { U[n] = gl.getUniformLocation(pr, n); });
        const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.clearColor(0, 0, 0, 0);
      } catch (e) { console.warn('lab fx off:', e.message); gl = null; return false; }
      cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ok = false; }, false);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      scale = (Q === 'low' ? 0.34 : dpr >= 2 ? 0.5 : 0.6) * dpr;   // half of the device resolution
      ok = true; lab.dataset.fx = Q === 'low' ? 'low' : 'high';
      return true;
    }
    function resize() {
      if (!ok) return;
      const w = G.W, h = G.H; if (!w || !h) return;
      let s = scale; const cap = 1.0e6;
      if (w * h * s * s > cap) s = Math.sqrt(cap / (w * h));
      const nw = Math.max(2, Math.round(w * s)), nh = Math.max(2, Math.round(h * s));
      if (nw !== bw || nh !== bh) { bw = cv.width = nw; bh = cv.height = nh; gl.viewport(0, 0, bw, bh); }
      fx.k = bw / w;
    }
    function draw(t, ox, oy) {
      if (!ok || !on) return;
      const now = t / 1000;
      // pulses: one every 1.4–3.6 s on a random cable, ~1.5 s to run down
      if (t > nextPulse) { pulses.push({ x: RODS[(Math.random() * RODS.length) | 0], t0: t, dur: 1300 + Math.random() * 600, amp: .7 + Math.random() * .5, fl: false }); nextPulse = t + 1400 + Math.random() * 2200; if (pulses.length > 4) pulses.shift(); }
      P.fill(0);
      for (let i = pulses.length - 1, j = 0; i >= 0 && j < 4; i--) {
        const p = pulses[i], k = (t - p.t0) / p.dur;
        if (k >= 1.05) { pulses.splice(i, 1); continue; }
        const fade = Math.min(1, k * 6) * (1 - clamp((k - .85) / .2, 0, 1));
        P[j * 4] = p.x; P[j * 4 + 2] = k; P[j * 4 + 3] = p.amp * fade; j++;
        if (!p.fl && k > .62) { p.fl = true; flashLeds(); }
      }
      const s = fx.k;
      gl.uniform2f(U.uRes, bw, bh);
      gl.uniform4f(U.uSt, (G.x + ox) * s, (G.y + oy) * s, G.SW * s, G.S * s);
      gl.uniform1f(U.uT, now); gl.uniform1f(U.uB, boot); gl.uniform1f(U.uQ, q);
      gl.uniform4fv(U.uP, P);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    // fps governor: only lowers resolution when the scene really struggles (< 24 fps), then drops dust, then stops
    let fr = 0, ft = 0, tries = 0;
    function govern(dt) {
      if (!ok || !on) return;
      fr++; ft += dt;
      if (ft < 2500) return;
      const fps = fr * 1000 / ft; fr = 0; ft = 0; fx.fps = Math.round(fps);
      if (fps >= 24) return;
      tries++;
      if (tries <= 2) { scale *= 0.72; q = 0; bw = 0; resize(); lab.dataset.fx = 'low'; }
      else if (fps < 18) { ok = false; cv.style.display = 'none'; lab.dataset.fx = 'off'; }
    }
    return { init, resize, draw, govern, k: 1, fps: 0,
      start() { on = ok; }, stop() { on = false; },
      setBoot(v) { boot = v; }, get ok() { return ok; }, get scale() { return scale; }, get q() { return q; } };
  })();

  /* ───────── living hero (living.js): the plate breathes in depth, gold sweeps, LEDs blink on their own; the cat
     breathes, follows the cursor with its head (±1.5°) and twitches an ear now and then ───────── */
  const hero = (() => {
    const LV = window.SXLiving;
    let plate = null, cat = null, on = false, scale = 1, eyes = [];
    const PAD = 56;
    const H = { a: 0, earT: -1e9, earSide: 0, nextEar: 0 };
    function init() {
      if (!LV || LV.MODE !== 'gl' || Q !== 'high' || reduced || !lab) return;
      const pimg = $('[data-lab-plate]', lab), pic = pimg && pimg.closest('picture');
      const cimg = $('.lab__catimg', lab), cpic = cimg && cimg.closest('picture'), catEl = $('[data-lab-cat]', lab);
      if (pimg && pic) plate = LV.manual(pic.parentNode, { key: 'plate', img: pimg, after: pic, cls: 'lab__gl', maxDpr: 1.25, map: [0, 0, 1, 1], eyes: false });
      if (cimg && cpic && catEl) cat = LV.manual(catEl, { key: 'cat', img: cimg, after: cpic, cls: 'lab__catgl', maxDpr: 2, map: [-0.08 / 1.16 * 1.16, -0.05, 1.16, 1.10], eyes: false });
      eyes = SX.$$('.lab__eye', catEl || lab).map((el) => ({ el, x: el.classList.contains('lab__eye--l') ? 0.66 : 0.887, y: el.classList.contains('lab__eye--l') ? 0.188 : 0.195 }));
      on = !!(plate || cat);
      if (plate) lab.classList.add('is-glp');
    }
    function layout() {
      if (!plate || !plate.cv) return;
      const x = -G.x - PAD, y = -G.y - PAD, w = G.W + PAD * 2, h = G.H + PAD * 2;
      plate.cv.style.cssText = 'left:' + x.toFixed(1) + 'px;top:' + y.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;height:' + h.toFixed(1) + 'px';
      plate.o.map = [x / G.SW, y / G.S, w / G.SW, h / G.S];
      plate.o.res = scale;
      plate.layout();
      if (cat && cat.cv) cat.layout();
    }
    function draw(t) {
      if (!on) return;
      if (plate && plate.ready && plate.cv && !plate.cv.style.width) layout();
      if (cat && cat.ready && cat.cv && !cat.sized) { cat.sized = true; cat.layout(); }
      const s = t / 1000;
      // camera: near pixels (pedestal, floor) follow the cat layer, the back wall lags, plus a slow drift
      const dx = M.x * 12 + Math.sin(s * .19) * 2.6, dy = M.y * 7 + Math.cos(s * .15) * 1.6;
      if (plate) plate.draw(t, { par: [-dx, -dy] });
      if (!cat || !cat.ready) return;
      // head: toward the cursor (or the tilt), eased
      const tgt = clamp((SX.fine ? M.mx : (M.gx || 0)) * 1.1, -1, 1) * 1.5 * DEG;
      H.a += (tgt - H.a) * 0.06;
      // ear twitch: a quick turn and settle every 5–12 s
      if (!H.nextEar) H.nextEar = t + 3000 + Math.random() * 4000;
      if (t > H.nextEar) { H.earT = t; H.earSide = Math.random() < .5 ? 0 : 1; H.nextEar = t + 5000 + Math.random() * 7000; }
      const k = (t - H.earT) / 420;
      const ea = k >= 0 && k < 1 ? Math.sin(k * Math.PI * 1.6) * Math.exp(-k * 2.6) * 5.5 * DEG * (H.earSide ? 1 : -1) : 0;
      const br = Math.sin(s * 2 * Math.PI / 4.4);
      cat.draw(t, { par: [-M.x * 2.2, -M.y * 1.4], warp: [H.a, H.earSide ? 0 : ea, H.earSide ? ea : 0, br] });
      // keep the DOM eye glows on the warped eyes
      const cw = cat.el.offsetWidth, ch = cat.el.offsetHeight, A = cw / ch;
      const ramp = Math.min(1, (t - cat.t0) / 1400);
      eyes.forEach((e) => {
        const qx = e.x * A, qy = e.y, px = .68 * A, py = .315, c = Math.cos(H.a), sn = Math.sin(H.a);
        const rx = px + c * (qx - px) - sn * (qy - py), ry = py + sn * (qx - px) + c * (qy - py);
        const ox = (rx - qx) * ch, oy = ((ry - qy) - br * .0026 * ramp) * ch;
        e.el.style.setProperty('--ex', ox.toFixed(2) + 'px'); e.el.style.setProperty('--ey', oy.toFixed(2) + 'px');
      });
    }
    // governor for the hero renderers: lower their resolution first when the frame rate dips
    let fr = 0, ft = 0, bad = 0, good = 0, t0 = 0;
    function govern(dt) {
      if (!on) return;
      const now = performance.now(); if (!t0) t0 = now;
      if (now - t0 < 4000) return;                      // ignore the load + entrance rush
      fr++; ft += dt; if (ft < 2500) return;
      const fps = fr * 1000 / ft; fr = 0; ft = 0;
      if (fps >= 50) { bad = 0; if (fps >= 57 && scale < 1 && ++good >= 3) { good = 0; scale = Math.min(1, scale / .82); layout(); } return; }
      good = 0; bad++;
      if (scale > .62) { scale *= .82; layout(); }
      else if (fps < 20 && bad > 4 && !(LV && LV.keep)) {
        on = false; if (plate) plate.release(); if (cat) cat.release(); lab.classList.remove('is-glp');
        eyes.forEach((e) => { e.el.style.removeProperty('--ex'); e.el.style.removeProperty('--ey'); });
      }
    }
    return { init, layout, draw, govern, get scale() { return scale; }, get on() { return on; } };
  })();

  /* ───────── stage geometry ───────── */
  const G = { W: 0, H: 0, S: 0, SW: 0, x: 0, y: 0 };
  let stage, room, layers = [], hsBtns = [];
  function layout() {
    if (!lab) return;
    const r = lab.getBoundingClientRect();
    const W = r.width, H = r.height, V = innerHeight;
    let catH, pedY, fxp;
    if (mob()) {
      const rr = room.getBoundingClientRect();
      catH = rr.height * 0.80; pedY = rr.bottom - r.top - rr.height * 0.05; fxp = 0.5;
    } else {
      catH = Math.min(0.40 * V, 0.46 * H); pedY = H * 0.80; fxp = W >= 1100 ? 0.53 : 0.5;
    }
    let S = catH / CAT;
    if (!mob()) {
      const pan = 46;
      const need = Math.max((Math.max(W * fxp, W * (1 - fxp)) + pan) / (0.5 * PA), (pedY + pan) / PED, (H - pedY + pan) / (1 - PED));
      S = Math.max(S, Math.min(need, 0.46 * V / CAT));
    }
    const SW = S * PA;
    Object.assign(G, { W, H, S, SW, x: W * fxp - SW * 0.5, y: pedY - S * PED });
    stage.style.cssText = 'width:' + SW.toFixed(1) + 'px;height:' + S.toFixed(1) + 'px;left:' + G.x.toFixed(1) + 'px;top:' + G.y.toFixed(1) + 'px';
    lab.style.setProperty('--cx', (fxp * 100).toFixed(1) + '%');
    const cv = $('[data-lab-fx]', lab);
    if (cv) cv.style.cssText = 'left:' + (-G.x).toFixed(1) + 'px;top:' + (-G.y).toFixed(1) + 'px;width:' + W + 'px;height:' + H + 'px' + (fx.ok || Q === 'off' ? '' : ';display:none');
    fx.resize();
    hero.layout();
    paint(true);
  }
  function leaders() {
    hsBtns.forEach((b) => {
      const cs = getComputedStyle(b);
      const dx = parseFloat(cs.getPropertyValue('--dx')) || 0, dy = parseFloat(cs.getPropertyValue('--dy')) || 0;
      const ln = $('.hs__ln', b); if (!ln) return;
      ln.style.width = Math.hypot(dx, dy).toFixed(1) + 'px';
      ln.style.transform = 'rotate(' + (Math.atan2(dy, dx) * 180 / Math.PI).toFixed(2) + 'deg)';
    });
  }

  /* ───────── parallax: mouse, drag with inertia, gyroscope, idle drift ───────── */
  const M = { mx: 0, my: 0, dx: 0, dy: 0, vx: 0, vy: 0, x: 0, y: 0, drag: null, lastMove: 0, gx: null, gy: null, g0: null };
  let lastPaint = '', visible = true, raf = 0, lastT = 0;
  function offsets(d) {
    const base = 24, per = 10;
    return [M.x * (base + per * (d - 1)), M.y * (base * .55 + per * .6 * (d - 1))];
  }
  function paint(force) {
    const key = M.x.toFixed(4) + ',' + M.y.toFixed(4);
    if (!force && key === lastPaint) return;
    lastPaint = key;
    layers.forEach((l) => { const [ox, oy] = offsets(l.d); l.el.style.transform = 'translate3d(' + ox.toFixed(2) + 'px,' + oy.toFixed(2) + 'px,0)'; });
  }
  function frame(t) {
    raf = 0;
    if (!visible || document.visibilityState !== 'visible') return;
    const dt = lastT ? Math.min(100, t - lastT) : 16; lastT = t;
    const k = dt / 16.7;
    if (!M.drag) {
      M.dx += M.vx * dt; M.dy += M.vy * dt;
      M.vx *= Math.pow(0.9, k); M.vy *= Math.pow(0.9, k);
      if (Math.abs(M.vx) < 1e-5) { M.dx *= Math.pow(0.988, k); M.dy *= Math.pow(0.988, k); }
      M.dx = clamp(M.dx, -1.4, 1.4); M.dy = clamp(M.dy, -1.1, 1.1);
    }
    const idle = t - M.lastMove > 2600 ? 1 : 0;
    const ix = idle ? Math.sin(t * 0.00023) * 0.22 : 0, iy = idle ? Math.sin(t * 0.00017 + 1.3) * 0.14 : 0;
    const gx = M.gx != null ? M.gx : 0, gy = M.gy != null ? M.gy : 0;
    const tx = clamp(-M.mx * 0.55 + M.dx + ix + gx, -1.5, 1.5), ty = clamp(-M.my * 0.5 + M.dy + iy + gy, -1.2, 1.2);
    const e = 1 - Math.pow(1 - 0.07, k);
    if (!reduced) { M.x += (tx - M.x) * e; M.y += (ty - M.y) * e; }
    paint(false);
    const [ox, oy] = offsets(1.3);
    fx.draw(t, ox, oy); fx.govern(dt);
    hero.draw(t); hero.govern(dt);
    raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && visible && document.visibilityState === 'visible') { lastT = 0; raf = requestAnimationFrame(frame); } };

  function wireInput() {
    const scene = $('[data-lab-scene]', lab);
    if (SX.fine) addEventListener('mousemove', (e) => {
      if (!visible) return;
      const r = lab.getBoundingClientRect();
      M.mx = clamp((e.clientX - r.left) / r.width * 2 - 1, -1, 1); M.my = clamp((e.clientY - r.top) / r.height * 2 - 1, -1, 1);
      M.lastMove = performance.now();
    }, { passive: true });
    let lx = 0, ly = 0, lt = 0;
    scene.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.hs, a, button')) return;
      M.drag = { x0: e.clientX, y0: e.clientY, dx0: M.dx, dy0: M.dy, id: e.pointerId, moved: false };
      lx = e.clientX; ly = e.clientY; lt = performance.now(); M.vx = M.vy = 0;
      try { scene.setPointerCapture(e.pointerId); } catch (err) {}
      lab.classList.add('is-drag');
    });
    scene.addEventListener('pointermove', (e) => {
      const d = M.drag; if (!d || e.pointerId !== d.id) return;
      M.dx = clamp(d.dx0 + (e.clientX - d.x0) / 240, -1.4, 1.4); M.dy = clamp(d.dy0 + (e.clientY - d.y0) / 300, -1.1, 1.1);
      const now = performance.now(), dt = Math.max(8, now - lt);
      M.vx = (e.clientX - lx) / 240 / dt; M.vy = (e.clientY - ly) / 300 / dt;
      lx = e.clientX; ly = e.clientY; lt = now; M.lastMove = now;
      if (Math.abs(e.clientX - d.x0) > 6) d.moved = true;
    });
    const end = (e) => {
      const d = M.drag; if (!d || (e && e.pointerId !== d.id)) return;
      M.drag = null; lab.classList.remove('is-drag');
      if (performance.now() - lt > 80) { M.vx = M.vy = 0; }
      if (d.moved) { const h = $('[data-lab-hint]', lab); if (h) h.classList.add('is-gone'); try { sessionStorage.setItem('sx:drag', '1'); } catch (err) {} }
    };
    scene.addEventListener('pointerup', end); scene.addEventListener('pointercancel', end); scene.addEventListener('lostpointercapture', end);
    try { if (sessionStorage.getItem('sx:drag')) { const h = $('[data-lab-hint]', lab); if (h) h.classList.add('is-gone'); } } catch (err) {}
    // gyroscope (Android and others that send it without a permission prompt; no prompt is ever shown)
    if (!SX.fine && 'DeviceOrientationEvent' in window && typeof DeviceOrientationEvent.requestPermission !== 'function') {
      addEventListener('deviceorientation', (e) => {
        if (e.gamma == null || e.beta == null) return;
        if (!M.g0) M.g0 = [e.gamma, e.beta];
        M.gx = clamp((e.gamma - M.g0[0]) / 18, -1, 1) * 0.9; M.gy = clamp((e.beta - M.g0[1]) / 22, -1, 1) * 0.6;
        M.lastMove = performance.now();
      }, { passive: true });
    }
  }

  /* ───────── eyes: slow blink now and then; LEDs flash when a pulse arrives ───────── */
  function blinkLoop() {
    const cat = $('[data-lab-cat]', lab); if (!cat || reduced) return;
    const once = () => { cat.classList.add('is-blink'); setTimeout(() => cat.classList.remove('is-blink'), 190); };
    const next = () => setTimeout(() => { if (visible && document.visibilityState === 'visible') { once(); if (Math.random() < 0.28) setTimeout(once, 330); } next(); }, 4200 + Math.random() * 5200);
    next();
  }
  let ledT = 0;
  function flashLeds() {
    const l = $('.lab__leds', lab); if (!l || reduced) return;
    const now = performance.now(); if (now - ledT < 500) return; ledT = now;
    l.classList.remove('is-flash'); void l.offsetWidth; l.classList.add('is-flash');
  }

  /* ───────── power-up entrance ───────── */
  function done() {
    root.classList.add('lab-seen');
    try { sessionStorage.setItem('sx:lab', '1'); } catch (e) {}
    fx.setBoot(1);
    const g = window.gsap;
    lab.classList.add('is-lit');
    if (g) g.set($$('.lab__dark, .lab__rim, .lab__catl, .lab__fogl, .lab__hsl, .lab__fx, .lab__gold, .lab__leds, .lab__eye, .br, .lab__scan, .edge, .rail, .deck, .lab__chips, .lab__copy > *, [data-lab-boot]', lab), { clearProps: 'opacity,filter,clipPath,scale,y,visibility' });
    paint(true);
    SX.emit('lab-ready', true);
  }
  function entrance() {
    const g = window.gsap;
    if (root.classList.contains('lab-seen') || !root.classList.contains('js-motion') || !g || reduced) { done(); return; }
    fx.setBoot(0);
    const bootEl = $('[data-lab-boot]', lab), tEl = $('[data-boot-t]', lab), bar = $('[data-boot-bar]', lab);
    const dark = $('.lab__dark', lab), gold = $('.lab__gold', lab), leds = $('.lab__leds', lab), cat = $('[data-lab-cat]', lab);
    const img = $('[data-lab-plate]', lab);
    let tl = null, skipped = false;
    const skip = () => { skipped = true; if (tl) tl.progress(1); };
    $('[data-boot-skip]', lab).addEventListener('click', skip);
    addEventListener('keydown', skip, { once: true });
    lab.addEventListener('pointerdown', skip, { once: true });
    addEventListener('wheel', skip, { once: true, passive: true });
    const ready = img && !(img.complete && img.naturalWidth) ? new Promise((res) => { img.addEventListener('load', res, { once: true }); img.addEventListener('error', res, { once: true }); setTimeout(res, 1600); }) : Promise.resolve();
    ready.then(() => {
      if (skipped) { done(); return; }
      const st = { b: 0 };
      tl = g.timeline({ defaults: { ease: 'power2.out' }, onComplete: done });
      ['300 K', '4 K', '100 mK', '10 mK'].forEach((v, i) => tl.call(() => { tEl.textContent = v; }, null, [0, .5, .95, 1.4][i]));
      tl.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: 1.75, ease: 'none' }, 0)
        // the dilution plates light up one by one
        .fromTo(gold, { opacity: 0, clipPath: 'inset(0% 0% 100% 0%)' }, { opacity: 1, clipPath: 'inset(0% 0% 64% 0%)', duration: .2 }, .08)
        .to(gold, { clipPath: 'inset(0% 0% 34% 0%)', duration: .2 }, .34)
        .to(gold, { clipPath: 'inset(0% 0% 0% 0%)', duration: .22 }, .6)
        .to(dark, { opacity: .74, duration: .8, ease: 'power1.in' }, .08)
        // cyan LEDs blink on
        .fromTo(leds, { opacity: 0 }, { opacity: 1, duration: .07, repeat: 3, yoyo: true, ease: 'none' }, .86)
        .to(leds, { opacity: .95, duration: .08 }, 1.14)
        // fog rolls in, the room lights up, the cat appears
        .to(dark, { opacity: 0, duration: .75, ease: 'power2.inOut' }, 1.0)
        .fromTo($('.lab__rim', lab), { opacity: 0 }, { opacity: .9, duration: .5 }, 1.0)
        .call(() => lab.classList.add('is-lit'), null, 1.5)
        .to(st, { b: 1, duration: .9, onUpdate: () => fx.setBoot(st.b) }, .98)
        .to($('.lab__fx', lab), { opacity: 1, duration: .3 }, .98)
        .fromTo($('.lab__fogl', lab), { opacity: 0 }, { opacity: 1, duration: .9 }, 1.0)
        .fromTo($('.lab__catl', lab), { opacity: 0 }, { opacity: 1, duration: .45 }, 1.04)
        .to(gold, { opacity: .22, duration: .6 }, 1.2)
        // eyes ignite
        .call(() => { cat.classList.add('is-ignite'); setTimeout(() => cat.classList.remove('is-ignite'), 1000); }, null, 1.42)
        .fromTo($$('.lab__eye', lab), { opacity: 0 }, { opacity: 1, duration: .16, ease: 'power3.in' }, 1.42)
        // HUD draws its brackets, copy and rails come in
        .fromTo($$('.br', lab), { scale: 0 }, { scale: 1, duration: .45, ease: 'power3.out', stagger: .05 }, 1.5)
        .fromTo($$('.lab__scan, .edge', lab), { opacity: 0 }, { opacity: .7, duration: .4 }, 1.55)
        .fromTo($$('.lab__copy > *', lab), { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: .6, stagger: .055, ease: 'power3.out' }, 1.45)
        .fromTo($$('.rail, .deck, .lab__chips', lab), { opacity: 0 }, { opacity: 1, duration: .55, stagger: .07 }, 1.6)
        .fromTo($$('.lab__hsl', lab), { opacity: 0 }, { opacity: 1, duration: .5 }, 1.75)
        .to(bootEl, { opacity: 0, duration: .3 }, 1.85);
    });
  }

  /* ───────── scroll story: Q-Day dolly, chapter parallax, cryostat ───────── */
  function story() {
    const g = window.gsap, ST = window.ScrollTrigger;
    const motion = g && ST && !reduced && Q !== 'off';
    const qd = $('[data-qd]');
    if (qd) {
      const steps = $$('[data-qd-s]', qd);
      if (!motion || mob()) { qd.classList.add('is-flat'); steps.forEach((s) => s.classList.add('is-on')); }
      else {
        g.registerPlugin(ST);
        const a = $('[data-qd-a]', qd), b = $('[data-qd-b]', qd), bar = $('[data-qd-bar]', qd);
        let cur = -1;
        ST.create({ trigger: qd, start: 'top top', end: 'bottom bottom', scrub: true, onUpdate: (s) => {
          const p = s.progress, m = clamp((p - .42) / .34, 0, 1);
          a.style.transform = 'scale(' + (1 + p * 1.5).toFixed(4) + ')';
          a.style.opacity = (0.7 * (1 - m)).toFixed(3);
          b.style.transform = 'scale(' + (1.25 - m * .2).toFixed(4) + ')';
          b.style.opacity = (0.62 * m).toFixed(3);
          bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
          const k = p < .34 ? 0 : p < .67 ? 1 : 2;
          if (k !== cur) { cur = k; steps.forEach((el, i) => el.classList.toggle('is-on', i === k)); }
        } });
      }
    }
    $$('.ch').forEach((ch) => {
      const img = $('[data-ch-img]', ch); if (!img) return;
      if (!motion) { img.style.transform = 'scale(1.06)'; return; }
      ST.create({ trigger: ch, start: 'top bottom', end: 'bottom top', scrub: true, onUpdate: (s) => { img.style.transform = 'scale(1.12) translate3d(0,' + ((s.progress - .5) * 9).toFixed(2) + '%,0)'; } });
    });
    const cs = $$('[data-cs]'), flow = $('[data-cryo-flow]');
    if (!motion) { cs.forEach((el) => el.classList.add('is-lit')); if (flow) flow.style.transform = 'none'; }
    else {
      cs.forEach((el) => ST.create({ trigger: el, start: 'top 80%', onEnter: () => el.classList.add('is-lit'), onLeaveBack: () => el.classList.remove('is-lit') }));
      const body = $('.cryo__body');
      if (flow && body) ST.create({ trigger: body, start: 'top 75%', end: 'bottom 60%', scrub: true, onUpdate: (s) => { flow.style.transform = 'scaleY(' + s.progress.toFixed(4) + ')'; } });
    }
  }

  /* ───────── nav floats over the lab until the page scrolls ───────── */
  function navState() {
    const nav = $('.nav'); if (!nav) return;
    const set = () => nav.classList.toggle('is-solid', scrollY > 40);
    addEventListener('scroll', set, { passive: true }); set();
  }

  function init() {
    navState();
    if (!lab) { story(); return; }
    stage = $('[data-lab-stage]', lab); room = $('[data-lab-room]', lab);
    layers = $$('.lab__l[data-depth]', stage).map((el) => ({ el, d: +el.dataset.depth }));
    hsBtns = $$('.hs', lab);
    fx.init();
    hero.init();
    if (!fx.ok && Q !== 'off') lab.dataset.fx = 'off';
    if (Q === 'off') { lab.dataset.fx = 'off'; const cv = $('[data-lab-fx]', lab); if (cv) cv.style.display = 'none'; }
    layout(); leaders();
    let rt = 0;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(layout, 80); });
    if ('ResizeObserver' in window) new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(layout, 80); }).observe(lab);
    wireInput();
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[es.length - 1].isIntersecting; if (visible) { fx.start(); kick(); } else fx.stop(); }, { rootMargin: '40px' }).observe(lab);
    fx.start(); kick();
    document.addEventListener('visibilitychange', kick);
    blinkLoop();
    entrance();
    story();
  }

  window.SXLab = { layout, flashLeds, stats: () => ({ fx: lab && lab.dataset.fx, fps: fx.fps, living: hero.on ? +hero.scale.toFixed(2) : 'off', lv: window.SXLiving && SXLiving.stats(), scale: +fx.scale.toFixed(3), q: fx.q, stage: Object.assign({}, G) }) };
  SX.ready(init);
})();

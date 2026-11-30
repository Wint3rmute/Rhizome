// social-reveal.mjs — a 7.5 s reveal animation of the GitHub social preview.
//
//   0.0–0.4 s  the landing gradient fades in
//   0.0–3.3 s  the logo intro replays at 1.5x, LARGE and centered: the network
//              sprouts, breathes and settles into the exact mark (the same
//              fixed-step spring simulation as intro.mjs, sampled faster),
//              then the wordmark rises letter by letter
//   3.5–4.3 s  the whole lockup shrinks and moves to its final spot
//   4.3–4.6 s  it crossfades to the committed lockup SVG and freezes —
//              pixel-exact from here on
//   4.6–5.9 s  the two app screenshots slide up from the bottom into their
//              final positions (back shot first, then the front one)
//   5.9–6.7 s  the tagline and subline fade in
//   6.7–7.5 s  crossfade to the committed rhizome-remotion-social.jpg and
//              hold, so the end frame IS the social preview
//
// Technique: everything is composited on one canvas in headless Chromium and
// piped to ffmpeg (see video.mjs). The background (gradient + veil) matches
// the landing page; the text is formed from crops of the committed
// rhizome-remotion-social.jpg (the last frame of the SocialReveal Remotion
// composition), so it is pixel-exact with zero font setup; the shots are
// the committed PNGs with their CSS shadow/border/rounded corners baked once.
// The logo intro is procedural (WebGL SDF, shader copied from intro.mjs —
// if this graduates from experiment, share that code instead).
//
//   node src/social-reveal.mjs --out renders/video/rhizome-social-reveal.mp4

import { simulate, readLockup } from './intro.mjs';
import { encodeVideo } from './video.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const W = 2560, H = 1280, FPS = 60, DUR = 7.5;
// The social preview's layout, doubled: the preview is 2560x1280.
const LOCKUP = { x: 144, y: 412, w: 800, h: (800 * 194.98) / 1089.19 };
const BACK = { x: 1200, y: 96, w: 1520, h: 855 };
const FRONT = { x: 1080, y: 536, w: 1520, h: 855 };
const RADIUS = 20;
const TAG = { x: 120, y: 570, w: 940, h: 200 };
const SUB = { x: 120, y: 800, w: 940, h: 70 };

// intro phase timings in INTRO time (the sim runs at 1.5x: tau = min(t*1.5, 5)).
const FADE_START = 2.9, FADE_END = 3.3;
const TEXT_START = 3.7, LETTER_DUR = 0.45, LETTER_STAGGER = 0.06;
// staging in VIDEO time.
const MOVE_START = 3.5, MOVE_END = 4.3;
const SHOT_DUR = 2 / 3, BACK_START = 4.6, FRONT_START = 5.2;
const TEXT_FADE_START = 5.9, TEXT_FADE_END = 6.7, TEXT_RISE_PX = 24;
const PREVIEW_START = 6.7, PREVIEW_END = 7.0;

const dataUrl = (file, mime) =>
  `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;

// Runs once in the page (awaited): decodes the static images, bakes the two
// shots with their CSS styling, and sets up the WebGL SDF mark renderer.
// Self-contained: page.evaluate serializes this, so no outer references.
// Exported for debugging (a single frame can be driven without ffmpeg).
export async function setupReveal(arg) {
  const { W, H } = arg;
  const bmp = async (url) => createImageBitmap(await (await fetch(url)).blob());
  // SVG has no bitmap decoder: rasterize the lockup through an <img>.
  const svg = (url) =>
    new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = url;
    });
  const [gradient, back, front, lockup, preview] = await Promise.all([
    bmp(arg.gradient),
    bmp(arg.back),
    bmp(arg.front),
    svg(arg.lockup),
    bmp(arg.preview),
  ]);

  // Bake each shot once: twin CSS shadows, rounded corners, hairline border.
  const bake = (src, w, h) => {
    const pad = 110;
    const c = document.createElement('canvas');
    c.width = w + pad * 2; c.height = h + pad * 2;
    const x = c.getContext('2d');
    const rr = () => { x.beginPath(); x.roundRect(pad, pad, w, h, 20); };
    x.save();
    rr(); x.fillStyle = '#000';
    x.shadowColor = 'rgba(0,0,0,0.12)'; x.shadowBlur = 6; x.shadowOffsetY = 2;
    x.fill();
    x.shadowColor = 'rgba(30,30,60,0.28)'; x.shadowBlur = 60; x.shadowOffsetY = 24;
    x.fill();
    x.restore();
    x.save();
    rr(); x.clip();
    x.drawImage(src, pad, pad, w, h);
    x.restore();
    rr();
    x.strokeStyle = 'rgba(0,0,0,0.08)'; x.lineWidth = 2;
    x.stroke();
    return c;
  };

  // WebGL signed-distance renderer for the growing network (from intro.mjs).
  const MAXC = 32, MAXK = 32;
  const gl = document.createElement('canvas');
  gl.width = W; gl.height = H;
  const g = gl.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
  const vs = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
  const fs = `precision highp float;
    uniform vec3 C[${MAXC}]; uniform vec4 K[${MAXK}]; uniform float KW[${MAXK}];
    uniform int nc; uniform int nk; uniform vec3 X; uniform float H; uniform float sk;
    float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
    void main(){
      vec2 px = vec2(gl_FragCoord.x, H - gl_FragCoord.y);
      vec2 p = (px - X.yz) / X.x;
      float d = 1e5;
      for (int i = 0; i < ${MAXC}; i++) { if (i >= nc) break;
        d = smin(d, length(p - C[i].xy) - C[i].z, sk); }
      for (int i = 0; i < ${MAXK}; i++) { if (i >= nk) break;
        vec2 a = K[i].xy, b = K[i].zw, pa = p - a, ba = b - a;
        float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
        d = smin(d, length(pa - ba * h) - KW[i], sk); }
      float cov = clamp(0.5 - d * X.x, 0.0, 1.0);
      gl_FragColor = vec4(cov, cov, cov, cov);
    }`;
  const sh = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; };
  const prog = g.createProgram();
  g.attachShader(prog, sh(g.VERTEX_SHADER, vs)); g.attachShader(prog, sh(g.FRAGMENT_SHADER, fs));
  g.linkProgram(prog); g.useProgram(prog);
  const buf = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(prog, 'p'); g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  const U = (n) => g.getUniformLocation(prog, n);
  const u = { C: U('C'), K: U('K'), KW: U('KW'), nc: U('nc'), nk: U('nk'), X: U('X'), H: U('H'), sk: U('sk') };

  const main = document.createElement('canvas'); main.width = W; main.height = H;
  const layer = document.createElement('canvas'); layer.width = W; layer.height = H;

  window.__rv = {
    ...arg, gradient, back, front, lockup, preview,
    bakedBack: bake(back, arg.BACK.w, arg.BACK.h),
    bakedFront: bake(front, arg.FRONT.w, arg.FRONT.h),
    main: main.getContext('2d'), mainEl: main,
    layer: layer.getContext('2d'), layerEl: layer,
    gl, g, u, MAXC, MAXK, paths: new Map(),
  };
}

// Runs per frame in the page: paints the whole reveal canvas, returns a PNG
// data URL for ffmpeg. Self-contained (see setupReveal). Exported for debugging.
export function drawReveal(k) {
  const S = window.__rv;
  const t = k / S.fps;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const smooth = (a, b, x) => { const q = clamp((x - a) / (b - a)); return q * q * (3 - 2 * q); };
  const easeOut = (x) => 1 - (1 - x) ** 3;
  const P = (d) => { if (!S.paths.has(d)) S.paths.set(d, new Path2D(d)); return S.paths.get(d); };
  const M = S.main, L = S.layer, { W, H } = S;

  // 1. background: the landing gradient (CSS `center/cover`) + pale veil.
  M.globalAlpha = 1;
  M.fillStyle = '#fff'; M.fillRect(0, 0, W, H);
  const iw = S.gradient.width, ih = S.gradient.height;
  const sc = Math.max(W / iw, H / ih);
  const dw = iw * sc, dh = ih * sc;
  M.globalAlpha = smooth(0, 0.4, t);
  M.drawImage(S.gradient, (W - dw) / 2, (H - dh) / 2, dw, dh);
  const veil = M.createLinearGradient(0, 0, W, 0);
  veil.addColorStop(0, 'rgba(255,255,255,0.55)');
  veil.addColorStop(0.45, 'rgba(255,255,255,0.2)');
  veil.addColorStop(0.7, 'rgba(255,255,255,0)');
  M.fillStyle = veil; M.fillRect(0, 0, W, H);
  M.globalAlpha = 1;

  // 2. the logo intro, LARGE and centered, at 1.5x (tau = intro time).
  //    The whole lockup then shrinks+moves to its final spot as one rigid
  //    map, crossfades to the committed SVG and freezes.
  const tau = Math.min(t * 1.5, 5.0);
  const mp = clamp((t - S.MOVE_START) / (S.MOVE_END - S.MOVE_START));
  const me = mp * mp * (3 - 2 * mp); // smoothstep: gentle departure + arrival
  const Sc = S.smC.s + (S.smF.s - S.smC.s) * me;
  const Ox = S.smC.ox + (S.smF.ox - S.smC.ox) * me;
  const Oy = S.smC.oy + (S.smF.oy - S.smC.oy) * me;
  const mark = { s: S.markSvg.s * Sc, tx: S.markSvg.tx * Sc + Ox, ty: S.markSvg.ty * Sc + Oy };
  const text = { s: Sc, tx: S.textX * Sc + Ox, ty: Oy };
  const showIntro = t < S.MOVE_END + 0.3;
  if (showIntro) {
    const fi = Math.min(S.frames.length - 1, Math.floor(tau * S.fps));
    const f = S.frames[fi];
    const fade = clamp((tau - S.FADE_START) / (S.FADE_END - S.FADE_START));
    L.setTransform(1, 0, 0, 1, 0, 0);
    L.globalCompositeOperation = 'source-over';
    L.globalAlpha = 1;
    L.clearRect(0, 0, W, H);
    L.globalCompositeOperation = 'lighter';
    const { g, u } = S;
    g.viewport(0, 0, W, H);
    g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    const C = new Float32Array(S.MAXC * 3), K = new Float32Array(S.MAXK * 4), KW = new Float32Array(S.MAXK);
    f.circles.slice(0, S.MAXC).forEach((c, i) => C.set(c, i * 3));
    f.caps.slice(0, S.MAXK).forEach((c, i) => { K.set(c.slice(0, 4), i * 4); KW[i] = c[4]; });
    g.uniform3fv(u.C, C); g.uniform4fv(u.K, K); g.uniform1fv(u.KW, KW);
    g.uniform1i(u.nc, Math.min(f.circles.length, S.MAXC)); g.uniform1i(u.nk, Math.min(f.caps.length, S.MAXK));
    g.uniform3f(u.X, mark.s, mark.tx, mark.ty); g.uniform1f(u.H, H); g.uniform1f(u.sk, 14);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    L.globalAlpha = 1 - fade;
    L.drawImage(S.gl, 0, 0);
    if (fade > 0) {
      L.globalAlpha = fade;
      L.fillStyle = '#fff';
      L.setTransform(mark.s, 0, 0, mark.s, mark.tx, mark.ty);
      L.fill(P(S.d));
      L.setTransform(1, 0, 0, 1, 0, 0);
    }
    L.fillStyle = '#fff';
    for (let i = 0; i < S.glyphs.length; i++) {
      const p = clamp((tau - S.TEXT_START - i * S.LETTER_STAGGER) / S.LETTER_DUR);
      if (p <= 0) continue;
      const e = easeOut(p);
      L.globalAlpha = e;
      L.setTransform(text.s, 0, 0, text.s, text.tx, text.ty + (1 - e) * 0.35 * 142 * Sc);
      L.fill(P(S.glyphs[i]));
    }
    L.setTransform(1, 0, 0, 1, 0, 0);
    L.globalAlpha = 1;
    L.globalCompositeOperation = 'source-in';
    L.fillStyle = '#000';
    L.fillRect(0, 0, W, H);
    // Crossfade the settled sim to the committed lockup SVG, then freeze.
    const lockAlpha = clamp((t - S.MOVE_END) / 0.3);
    if (lockAlpha < 1) {
      M.globalAlpha = 1 - lockAlpha;
      M.drawImage(S.layerEl, 0, 0);
      M.globalAlpha = 1;
    }
    if (lockAlpha > 0) {
      M.globalAlpha = lockAlpha;
      M.drawImage(S.lockup, S.LOCKUP.x, S.LOCKUP.y, S.LOCKUP.w, S.LOCKUP.h);
      M.globalAlpha = 1;
    } else if (t >= S.MOVE_END) {
      M.drawImage(S.layerEl, 0, 0);
    }
  } else {
    M.drawImage(S.lockup, S.LOCKUP.x, S.LOCKUP.y, S.LOCKUP.w, S.LOCKUP.h);
  }

  // 3. the screenshots slide up from the bottom (back first, then front).
  const slide = (shot, baked, t0) => {
    const p = clamp((t - t0) / S.SHOT_DUR);
    if (p <= 0) return;
    const y = shot.y + (H - shot.y) * (1 - easeOut(p));
    M.drawImage(baked, shot.x - 110, y - 110);
  };
  slide(S.BACK, S.bakedBack, S.BACK_START);
  slide(S.FRONT, S.bakedFront, S.FRONT_START);

  // 4. the tagline and subline fade in (pixel-exact crops of the preview).
  const ta = smooth(S.TEXT_FADE_START, S.TEXT_FADE_END, t);
  if (ta > 0) {
    const dy = (1 - easeOut(ta)) * S.TEXT_RISE_PX;
    M.globalAlpha = ta;
    M.drawImage(S.preview, S.TAG.x, S.TAG.y, S.TAG.w, S.TAG.h, S.TAG.x, S.TAG.y + dy, S.TAG.w, S.TAG.h);
    M.drawImage(S.preview, S.SUB.x, S.SUB.y, S.SUB.w, S.SUB.h, S.SUB.x, S.SUB.y + dy, S.SUB.w, S.SUB.h);
    M.globalAlpha = 1;
  }

  // 5. crossfade to the committed preview and hold: the end frame IS
  // rhizome-remotion-social.jpg.
  const pa = clamp((t - S.PREVIEW_START) / (S.PREVIEW_END - S.PREVIEW_START));
  if (pa > 0) {
    M.globalAlpha = pa;
    M.drawImage(S.preview, 0, 0);
    M.globalAlpha = 1;
  }
  return S.mainEl.toDataURL('image/png');
}

export function revealSetupArg(fps = FPS) {
  const lockupFile = path.join(here, '../remotion/public/lockup-ref.svg');
  const lk = readLockup(lockupFile);
  const sim = simulate({ fps });

  // Two placements of the lockup viewBox, interpolated rigidly during the
  // move: centered at 60% frame width (like intro.mjs's finale), then the
  // social preview's lockup rect.
  const vb = lk.viewBox;
  const centeredW = 0.6 * W;
  const sC = centeredW / vb.w;
  const smC = { s: sC, ox: (W - centeredW) / 2 - vb.x * sC, oy: (H - vb.h * sC) / 2 - vb.y * sC };
  const sF = LOCKUP.w / vb.w;
  const smF = { s: sF, ox: LOCKUP.x - vb.x * sF, oy: LOCKUP.y - vb.y * sF };

  return {
    W, H, fps, DUR,
    LOCKUP, BACK, FRONT, TAG, SUB,
    FADE_START, FADE_END, TEXT_START, LETTER_DUR, LETTER_STAGGER,
    MOVE_START, MOVE_END,
    SHOT_DUR, BACK_START, FRONT_START,
    TEXT_FADE_START, TEXT_FADE_END, TEXT_RISE_PX,
    PREVIEW_START, PREVIEW_END,
    frames: sim.frames,
    d: sim.d,
    markSvg: lk.mark,
    textX: lk.textX,
    smC, smF,
    glyphs: lk.glyphs,
    gradient: dataUrl(path.join(here, '../remotion/public/gradient.jpg'), 'image/jpeg'),
    back: dataUrl(path.join(here, '../remotion/public/drone-overview.png'), 'image/png'),
    front: dataUrl(path.join(here, '../remotion/public/drone-main.png'), 'image/png'),
    // The lockup SVG has a viewBox but no width/height, which
    // createImageBitmap cannot decode — stamp the placed size on it.
    lockup:
      `data:image/svg+xml;base64,${Buffer.from(
        fs
          .readFileSync(lockupFile, 'utf8')
          .replace('<svg ', `<svg width="${LOCKUP.w}" height="${LOCKUP.h}" `),
      ).toString('base64')}`,
    preview: dataUrl(path.join(here, '../renders/video/rhizome-remotion-social.jpg'), 'image/jpeg'),
  };
}

export async function renderReveal({ out, fps = FPS }) {
  await encodeVideo({
    out, width: W, height: H, fps, frames: Math.round(DUR * fps),
    setup: setupReveal,
    setupArg: revealSetupArg(fps),
    draw: drawReveal,
    frameArg: (k) => k,
    poster: DUR - 0.5,
  });
  console.log(`wrote ${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(1)} MB)`);
}

const isCLI = typeof process !== 'undefined' && process.argv && import.meta.url === `file://${process.argv[1]}`;
if (isCLI) {
  const args = process.argv.slice(2);
  const get = (k, d) => {
    const i = args.indexOf(`--${k}`);
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d;
  };
  const out = get('out', path.join(here, '../renders/video/rhizome-social-reveal.mp4'));
  fs.mkdirSync(path.dirname(out) || '.', { recursive: true });
  await renderReveal({ out, fps: +get('fps', FPS) });
}

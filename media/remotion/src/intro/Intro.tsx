import React, { useEffect, useRef } from "react";
import {
  AbsoluteFill,
  Composition,
  continueRender,
  delayRender,
  staticFile,
  useCurrentFrame,
  cancelRender,
} from "remotion";
import {
  DURATION_IN_FRAMES,
  FPS,
  VARIANTS,
  frameState,
  parseLockup,
  type FrameState,
  type Lockup,
  type Variant,
} from "./sim";

const W = 1920;
const H = 1080;

// ------------------------------------------------------ WebGL SDF layer ---
// The organic phase blends dots and capsules in a signed-distance shader
// (smooth union, so joints round themselves and never break, however
// degenerate the geometry). Ported 1:1 from the retired headless-Chromium
// pipeline; coverage is white-on-alpha, the ink colour is applied once below.

const MAXC = 32;
const MAXK = 32;

const VERTEX_SHADER = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }";

const FRAGMENT_SHADER = `precision highp float;
  uniform vec3 C[${MAXC}]; uniform vec4 K[${MAXK}]; uniform float KW[${MAXK}];
  uniform int nc; uniform int nk; uniform vec3 X; uniform float H; uniform float sk;
  float smin(float a, float b, float k){ float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
  void main(){
    vec2 px = vec2(gl_FragCoord.x, H - gl_FragCoord.y);
    vec2 p = (px - X.yz) / X.x;          // screen px -> mark units
    float d = 1e5;
    for (int i = 0; i < ${MAXC}; i++) { if (i >= nc) break;
      d = smin(d, length(p - C[i].xy) - C[i].z, sk); }
    for (int i = 0; i < ${MAXK}; i++) { if (i >= nk) break;
      vec2 a = K[i].xy, b = K[i].zw, pa = p - a, ba = b - a;
      float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
      d = smin(d, length(pa - ba * h) - KW[i], sk); }
    float cov = clamp(0.5 - d * X.x, 0.0, 1.0);   // 1px anti-aliased edge
    gl_FragColor = vec4(cov, cov, cov, cov);
  }`;

interface SdfRenderer {
  draw: (f: FrameState) => HTMLCanvasElement;
}

function createSdfRenderer(): SdfRenderer {
  const glCanvas = document.createElement("canvas");
  glCanvas.width = W;
  glCanvas.height = H;
  const g = glCanvas.getContext("webgl", {
    premultipliedAlpha: true,
    preserveDrawingBuffer: true,
    antialias: false,
  });
  if (!g) throw new Error("WebGL context creation failed");
  const sh = (type: number, src: string) => {
    const s = g.createShader(type)!;
    g.shaderSource(s, src);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s)!);
    return s;
  };
  const prog = g.createProgram()!;
  g.attachShader(prog, sh(g.VERTEX_SHADER, VERTEX_SHADER));
  g.attachShader(prog, sh(g.FRAGMENT_SHADER, FRAGMENT_SHADER));
  g.linkProgram(prog);
  g.useProgram(prog);
  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(prog, "p");
  g.enableVertexAttribArray(loc);
  g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  const U = (n: string) => g.getUniformLocation(prog, n)!;
  const u = {
    C: U("C"),
    K: U("K"),
    KW: U("KW"),
    nc: U("nc"),
    nk: U("nk"),
    X: U("X"),
    H: U("H"),
    sk: U("sk"),
  };

  return {
    draw: (f) => {
      g.viewport(0, 0, W, H);
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      const C = new Float32Array(MAXC * 3);
      const K = new Float32Array(MAXK * 4);
      const KW = new Float32Array(MAXK);
      f.circles.slice(0, MAXC).forEach((c, i) => C.set(c, i * 3));
      f.caps.slice(0, MAXK).forEach((c, i) => {
        K.set(c.slice(0, 4), i * 4);
        KW[i] = c[4];
      });
      g.uniform3fv(u.C, C);
      g.uniform4fv(u.K, K);
      g.uniform1fv(u.KW, KW);
      g.uniform1i(u.nc, Math.min(f.circles.length, MAXC));
      g.uniform1i(u.nk, Math.min(f.caps.length, MAXK));
      g.uniform3f(u.X, f.mark.s, f.mark.tx, f.mark.ty);
      g.uniform1f(u.H, H);
      g.uniform1f(u.sk, f.smoothK);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      return glCanvas;
    },
  };
}

// ------------------------------------------------------------- drawing ---
// Per-canvas scratch state: the coverage layer and the Path2D cache,
// persisted across frames of the same browser tab. The WebGL SDF renderer is
// created lazily on first use (the retired organic phase is the only thing
// that needs it), so exact-only compositions never touch the GPU.

interface CanvasCtx {
  sdf: SdfRenderer | null;
  layer: CanvasRenderingContext2D;
  layerEl: HTMLCanvasElement;
  paths: Map<string, Path2D>;
}

const ctxCache = new WeakMap<HTMLCanvasElement, CanvasCtx>();

function getCanvasCtx(canvas: HTMLCanvasElement): CanvasCtx {
  const cached = ctxCache.get(canvas);
  if (cached) return cached;
  const layerEl = document.createElement("canvas");
  layerEl.width = W;
  layerEl.height = H;
  const layer = layerEl.getContext("2d")!;
  const ctx: CanvasCtx = {
    sdf: null,
    layer,
    layerEl,
    paths: new Map(),
  };
  ctxCache.set(canvas, ctx);
  return ctx;
}

// Composes the mark (SDF and/or exact path) and the wordmark onto the main
// canvas: coverage on `layer`, tinted with the ink colour via 'source-in',
// then over the background. Last frame = the exact committed lockup.
function drawFrame(canvas: HTMLCanvasElement, f: FrameState): void {
  const S = getCanvasCtx(canvas);
  const P = (d: string) => {
    if (!S.paths.has(d)) S.paths.set(d, new Path2D(d));
    return S.paths.get(d)!;
  };
  const L = S.layer;

  // mark coverage on `layer` (white, alpha = coverage), summed with 'lighter'
  L.setTransform(1, 0, 0, 1, 0, 0);
  L.globalCompositeOperation = "source-over";
  L.globalAlpha = 1;
  L.clearRect(0, 0, W, H);
  L.globalCompositeOperation = "lighter";
  if (f.sdfAlpha > 0) {
    if (!S.sdf) S.sdf = createSdfRenderer();
    L.globalAlpha = f.sdfAlpha;
    L.drawImage(S.sdf.draw(f), 0, 0);
  }
  if (f.exactAlpha > 0) {
    L.globalAlpha = f.exactAlpha;
    L.fillStyle = "#fff";
    L.setTransform(f.mark.s, 0, 0, f.mark.s, f.mark.tx, f.mark.ty);
    L.fill(P(f.d));
    L.setTransform(1, 0, 0, 1, 0, 0);
  }
  // wordmark glyphs (coverage too, so the ink colour is applied once)
  L.fillStyle = "#fff";
  for (const gl of f.glyphs) {
    if (gl.alpha <= 0) continue;
    L.globalAlpha = gl.alpha;
    L.setTransform(f.text.s, 0, 0, f.text.s, f.text.tx, f.text.ty + gl.dy);
    L.fill(P(gl.d));
  }
  L.setTransform(1, 0, 0, 1, 0, 0);
  L.globalAlpha = 1;
  L.globalCompositeOperation = "source-in";
  L.fillStyle = f.ink;
  L.fillRect(0, 0, W, H);

  const M = canvas.getContext("2d")!;
  M.fillStyle = f.bg;
  M.fillRect(0, 0, W, H);
  M.drawImage(S.layerEl, 0, 0);
}

// ------------------------------------------------------------- loading ---
// The lockup SVG comes from public/ at render time; every frame waits for it
// via delayRender (the parse itself is synchronous once fetched).

let lockupPromise: Promise<Lockup> | null = null;
const getLockup = (): Promise<Lockup> => {
  if (!lockupPromise) {
    lockupPromise = fetch(staticFile("lockup-ref.svg")).then((r) => r.text()).then(parseLockup);
  }
  return lockupPromise;
};

export const IntroCard: React.FC<{ variant: Variant }> = ({ variant }) => {
  const frame = useCurrentFrame();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handle = delayRender();
    let cancelled = false;
    getLockup().then(
      (lockup) => {
        if (cancelled) return;
        drawFrame(canvas, frameState(frame, variant, lockup, W, H));
        continueRender(handle);
      },
      (err) => {
        cancelRender(err instanceof Error ? err : new Error(String(err)));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [frame, variant]);

  return (
    <AbsoluteFill style={{ backgroundColor: VARIANTS[variant].bg }}>
      <canvas ref={canvasRef} width={W} height={H} style={{ width: W, height: H }} />
    </AbsoluteFill>
  );
};

export const IntroComposition: React.FC = () => {
  return (
    <Composition
      id="Intro"
      component={IntroCard}
      durationInFrames={DURATION_IN_FRAMES}
      fps={FPS}
      width={W}
      height={H}
      defaultProps={{ variant: "light" as Variant }}
    />
  );
};

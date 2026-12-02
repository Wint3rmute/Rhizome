// The intro's motion model, ported 1:1 from the retired headless-Chromium
// pipeline (logo/src/intro.mjs). Every dot size, bar length and position is
// a damped spring chasing a target, integrated with a fixed step from a
// fixed seed, so every render is identical.
//
//   0.0–1.4 s  sprout   bars grow out of a seed at the hub, branch by branch;
//                       decoy branches (not in the logo) sprout alongside
//   1.2–2.8 s  breathe  dots swell and shrink, decoys retract into their
//                       parents, everything drifts toward its true position
//   2.9–3.3 s  settle   the organic shape crossfades into the exact mark
//   3.1–3.8 s  slide    the mark moves into its lockup position
//   3.7–4.5 s  wordmark "Rhizome" rises in letter by letter
//   4.5–5.0 s  hold     the finished lockup
//
// The springs are integrated eagerly for all frames at module load (~300
// frames x 10 substeps of trivial math): Remotion renders frames across
// concurrent browser tabs, so per-frame state cannot be carried between
// renders — it has to be precomputed.

import { renderMolecule, mulberry32 } from "../../../src/molecule.mjs";

export const FPS = 60;
export const DURATION_IN_FRAMES = Math.round(5.0 * FPS);

export const VARIANTS = {
  light: { bg: "#ffffff", ink: "#000000" },
  dark: { bg: "#0d1117", ink: "#ffffff" },
} as const;

export type Variant = keyof typeof VARIANTS;

const T = {
  breatheEnd: 2.8,
  fadeStart: 2.9,
  fadeEnd: 3.3,
  slideStart: 3.1,
  slideEnd: 3.8,
  textStart: 3.7,
  letterDur: 0.45,
  letterStagger: 0.06,
} as const;

const SEED = 7;
const DECOYS = 7;

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x: number) => 1 - (1 - x) ** 3;

// ---------------------------------------------------------------- lockup ---
// Pull the composition straight out of the committed lockup SVG: its viewBox,
// the mark's transform and the wordmark path, split into per-letter glyphs.
export interface Lockup {
  viewBox: { x: number; y: number; w: number; h: number };
  mark: { tx: number; ty: number; s: number };
  textX: number;
  glyphs: string[];
}

export function parseLockup(svg: string): Lockup {
  const vb = svg.match(/viewBox="([^"]+)"/)![1].split(/\s+/).map(Number);
  const m = svg.match(/<g transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)"/)!;
  const t = svg.match(/<g transform="translate\(([-\d.]+) 0\)"><path d="([^"]+)"/)!;
  const sub = t[2]
    .split(/(?=M)/)
    .filter(Boolean)
    .map((d) => {
      const nums = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      let x0 = Infinity;
      let x1 = -Infinity;
      for (let i = 0; i < nums.length; i += 2) {
        x0 = Math.min(x0, nums[i]);
        x1 = Math.max(x1, nums[i]);
      }
      return { d, x0, x1 };
    })
    .sort((a, b) => a.x0 - b.x0);
  // A glyph = subpaths that overlap a lot in x (outline + counters, i + its dot).
  const glyphs: { d: string; x0: number; x1: number }[] = [];
  for (const s of sub) {
    const g = glyphs[glyphs.length - 1];
    const ov = g ? Math.min(g.x1, s.x1) - Math.max(g.x0, s.x0) : -1;
    if (g && ov > 0.3 * Math.min(g.x1 - g.x0, s.x1 - s.x0)) {
      g.d += s.d;
      g.x0 = Math.min(g.x0, s.x0);
      g.x1 = Math.max(g.x1, s.x1);
    } else {
      glyphs.push({ ...s });
    }
  }
  return {
    viewBox: { x: vb[0], y: vb[1], w: vb[2], h: vb[3] },
    mark: { tx: +m[1], ty: +m[2], s: +m[3] },
    textX: +t[1],
    glyphs: glyphs.map((g) => g.d),
  };
}

// -------------------------------------------------------------- simulate ---
interface Spring {
  x: number;
  v: number;
  k: number;
  c: number;
}
const spring = (f: number, zeta: number): Spring => {
  const w = 2 * Math.PI * f;
  return { x: 0, v: 0, k: w * w, c: 2 * zeta * w };
};
const step = (s: Spring, target: number, dt: number) => {
  s.v += (s.k * (target - s.x) - s.c * s.v) * dt;
  s.x += s.v * dt;
};

interface Entity {
  id: number;
  parent: number;
  decoy: boolean;
  fx: number;
  fy: number;
  r: number;
  w: number;
  spawn: number;
  retract: number;
  wx: number;
  wy: number;
  ph: number;
  g: Spring;
  rho: Spring;
  ox: Spring;
  oy: Spring;
}

export interface SimFrame {
  t: number;
  circles: [number, number, number][];
  caps: [number, number, number, number, number][];
}

export interface Sim {
  d: string;
  bounds: { x: number; y: number; w: number; h: number };
  frames: SimFrame[];
}

function buildSim(fps: number): Sim {
  const { d, graph, bounds, cfg } = renderMolecule({ preset: "reference" });
  const rng = mulberry32(SEED);
  const nodes = graph.nodes;
  const hubId = nodes.findIndex((n) => n.kind === "hub");
  const hub = nodes[hubId];
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;

  // tree from the hub: parent + width of the bar leading to each node
  const parent = new Map<number, number>([[hubId, -1]]);
  const barW = new Map<number, number>();
  const queue = [hubId];
  while (queue.length) {
    const a = queue.shift()!;
    for (const e of graph.edges) {
      const b = e.a === a ? e.b : e.b === a ? e.a : -1;
      if (b >= 0 && !parent.has(b)) {
        parent.set(b, a);
        barW.set(b, e.w);
        queue.push(b);
      }
    }
  }

  // growing entities: every real non-hub node, plus decoy branches
  const ents: Entity[] = [];
  const spawnOf = new Map<number, number>([[hubId, 0.12]]);
  const order = [...parent.keys()].filter((i) => i !== hubId);
  const armOrder = order.filter((i) => parent.get(i) === hubId).sort(() => rng() - 0.5);
  armOrder.forEach((i, k) => spawnOf.set(i, 0.22 + k * 0.13 + rng() * 0.05));
  for (const i of order) {
    if (!spawnOf.has(i)) spawnOf.set(i, spawnOf.get(parent.get(i)!)! + 0.38 + rng() * 0.12);
  }
  for (const i of order) {
    const n = nodes[i];
    const a = rng() * Math.PI * 2;
    ents.push({
      id: i,
      parent: parent.get(i)!,
      decoy: false,
      fx: n.x,
      fy: n.y,
      r: n.r,
      w: barW.get(i)!,
      spawn: spawnOf.get(i)!,
      retract: Infinity,
      wx: Math.cos(a) * (18 + rng() * 22),
      wy: Math.sin(a) * (18 + rng() * 22),
      ph: rng() * Math.PI * 2,
      g: spring(1.5, 0.5), // growth 0..1 (overshoots)
      rho: spring(2.2, 0.35), // radius multiplier
      ox: spring(1.2, 0.7),
      oy: spring(1.2, 0.7),
    });
  }
  const realIds = order;
  for (let k = 0; k < DECOYS; k++) {
    const p = k < 2 ? hubId : realIds[Math.floor(rng() * realIds.length)];
    const pn = nodes[p];
    const out = p === hubId ? rng() * Math.PI * 2 : Math.atan2(pn.y - cy, pn.x - cx);
    const a = out + (rng() - 0.5) * 1.9;
    const len = 55 + rng() * 60;
    ents.push({
      id: -1,
      parent: p,
      decoy: true,
      fx: pn.x + Math.cos(a) * len,
      fy: pn.y + Math.sin(a) * len,
      r: 15 + rng() * 15,
      w: cfg.barW * (0.6 + rng() * 0.25),
      spawn: p === hubId ? 0.3 + rng() * 0.4 : spawnOf.get(p)! + 0.25 + rng() * 0.5,
      retract: 1.55 + rng() * 0.9,
      wx: 0,
      wy: 0,
      ph: rng() * Math.PI * 2,
      g: spring(1.5, 0.5),
      rho: spring(2.2, 0.35),
      ox: spring(1.2, 0.7),
      oy: spring(1.2, 0.7),
    });
  }
  const seed = spring(2.0, 0.55); // the dot the network germinates from

  // state of a node's current centre (hub stays put)
  const pos = new Map<number, [number, number]>([[hubId, [hub.x, hub.y]]]);
  const byId = new Map(ents.filter((e) => !e.decoy).map((e) => [e.id, e]));
  const posOf = (id: number): [number, number] => {
    if (pos.has(id)) return pos.get(id)!;
    const e = byId.get(id)!;
    const pp = posOf(e.parent);
    const pf = nodes[e.parent];
    const g = Math.max(0, e.g.x);
    const p: [number, number] = [
      pp[0] + g * (e.fx + e.ox.x - pf.x),
      pp[1] + g * (e.fy + e.oy.x - pf.y),
    ];
    pos.set(id, p);
    return p;
  };

  const frames = Math.round(5.0 * fps);
  const SUB = 10;
  const dt = 1 / (fps * SUB);
  const out: SimFrame[] = [];
  let t = 0;
  for (let k = 0; k < frames; k++) {
    for (let s = 0; s < SUB; s++, t += dt) {
      step(seed, t < 0.42 ? 34 : 0, dt);
      for (const e of ents) {
        const live = t >= e.spawn;
        step(e.g, live && t < e.retract ? 1 : 0, dt);
        const env = smooth(e.spawn + 0.25, e.spawn + 0.6, t) * (1 - smooth(2.1, T.breatheEnd, t));
        step(e.rho, 1 + env * 0.42 * Math.sin(2 * Math.PI * 1.15 * t + e.ph), dt);
        const drift = 1 - smooth(1.5, T.breatheEnd, t);
        step(e.ox, e.wx * drift, dt);
        step(e.oy, e.wy * drift, dt);
      }
    }
    pos.clear();
    pos.set(hubId, [hub.x, hub.y]);
    const circles: [number, number, number][] = [];
    const caps: [number, number, number, number, number][] = [];
    if (seed.x > 0.5) circles.push([hub.x, hub.y, seed.x]);
    for (const e of ents) {
      if (t < e.spawn) continue;
      const g = Math.max(0, e.g.x);
      if (g < 0.003) continue;
      const pp = posOf(e.parent);
      const pf = nodes[e.parent];
      const tip = e.decoy
        ? ([pp[0] + g * (e.fx - pf.x), pp[1] + g * (e.fy - pf.y)] as [number, number])
        : posOf(e.id);
      caps.push([pp[0], pp[1], tip[0], tip[1], (e.w / 2) * clamp(g * 3)]);
      const r = e.r * Math.max(0, e.rho.x) * g ** 1.2;
      if (r > 0.5) circles.push([tip[0], tip[1], r]);
    }
    out.push({ t, circles, caps });
  }
  return { d, bounds, frames: out };
}

// One eager integration for the whole composition, shared by every frame.
export const SIM: Sim = buildSim(FPS);

// ----------------------------------------------------------- per frame ---
export interface GlyphState {
  d: string;
  alpha: number;
  dy: number;
}

export interface FrameState {
  bg: string;
  ink: string;
  d: string;
  mark: { s: number; tx: number; ty: number };
  circles: [number, number, number][];
  caps: [number, number, number, number, number][];
  smoothK: number;
  sdfAlpha: number;
  exactAlpha: number;
  glyphs: GlyphState[];
  text: { s: number; tx: number; ty: number };
}

export function frameState(
  frame: number,
  variant: Variant,
  lockup: Lockup,
  width: number,
  height: number,
): FrameState {
  const v = VARIANTS[variant];
  const f = SIM.frames[frame];
  const t = f.t;
  const { bounds } = SIM;

  // start: the mark alone, centred, half the frame tall
  const s0 = (0.5 * height) / bounds.h;
  const start = {
    s: s0,
    tx: width / 2 - (bounds.x + bounds.w / 2) * s0,
    ty: height / 2 - (bounds.y + bounds.h / 2) * s0,
  };
  // end: the lockup, centred, 60% of the frame wide
  const Ls = (0.6 * width) / lockup.viewBox.w;
  const ox = (width - lockup.viewBox.w * Ls) / 2 - lockup.viewBox.x * Ls;
  const oy = (height - lockup.viewBox.h * Ls) / 2 - lockup.viewBox.y * Ls;
  const end = { s: lockup.mark.s * Ls, tx: lockup.mark.tx * Ls + ox, ty: lockup.mark.ty * Ls + oy };
  const text = { s: Ls, tx: lockup.textX * Ls + ox, ty: oy };

  const fade = clamp((t - T.fadeStart) / (T.fadeEnd - T.fadeStart));
  const sl = easeInOut(clamp((t - T.slideStart) / (T.slideEnd - T.slideStart)));
  const mark = {
    s: start.s + (end.s - start.s) * sl,
    tx: start.tx + (end.tx - start.tx) * sl,
    ty: start.ty + (end.ty - start.ty) * sl,
  };
  const glyphs = lockup.glyphs.map((d, i) => {
    const p = clamp((t - T.textStart - i * T.letterStagger) / T.letterDur);
    return { d, alpha: easeOut(p), dy: (1 - easeOut(p)) * 0.35 * 142 * Ls };
  });
  return {
    bg: v.bg,
    ink: v.ink,
    d: SIM.d,
    mark,
    circles: f.circles,
    caps: f.caps,
    smoothK: 14,
    sdfAlpha: 1 - fade,
    exactAlpha: fade,
    glyphs,
    text,
  };
}

// Where the loose components of the launch video swim: a school of fish that
// keeps together, mills around and follows its connections. Worked out ahead
// for every frame, from a fixed seed, so each run films the same motion.

export interface Point {
  x: number;
  y: number;
}

export interface Swarm {
  count: number;
  /** Pairs of members that are connected, and so stay near each other. */
  links: [number, number][];
  frames: number;
  fps: number;
  /** The water they keep to, around 0, 0. */
  radius: Point;
}

/** A small seeded random number generator (mulberry32), 0 to 1. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nearer than this, two push apart. Smaller than a box, so boxes overlap. */
const ELBOW = 42;
const SIGHT = 100;
const SLOWEST = 32;
const FASTEST = 85;

/** The positions of every member on every frame. */
export function swim({ count, links, frames, fps, radius }: Swarm): Point[][] {
  const next = random(7);
  const fish = Array.from({ length: count }, () => {
    const angle = next() * 2 * Math.PI;
    const out = Math.sqrt(next());
    return {
      x: Math.cos(angle) * out * radius.x,
      y: Math.sin(angle) * out * radius.y,
      vx: -Math.sin(angle) * 50,
      vy: Math.cos(angle) * 50,
      // Each wanders on its own, at its own pace.
      pace: [0.7 + next(), 0.7 + next()],
      phase: [next() * 7, next() * 7],
    };
  });
  const dt = 1 / fps;
  const path: Point[][] = [];
  for (let frame = 0; frame < frames; frame++) {
    path.push(fish.map(({ x, y }) => ({ x, y })));
    const time = frame * dt;
    const eye = {
      x: 40 * Math.sin(time * 0.6),
      y: 20 * Math.sin(time * 0.9),
    };
    // Where the school is as a whole, so that it can be steered to the eye.
    const middle = {
      x: fish.reduce((sum, one) => sum + one.x, 0) / count,
      y: fish.reduce((sum, one) => sum + one.y, 0) / count,
    };
    const pulls = fish.map((one, i) => {
      const dx = one.x - eye.x;
      const dy = one.y - eye.y;
      const away = Math.hypot(dx, dy) || 1;
      // Round the eye of the school, in a ring about it, so that they neither
      // bunch up in the middle nor leave the water.
      const out = 0.7 - Math.hypot(dx / radius.x, dy / radius.y);
      let ax = (-dy / away) * 45 + (dx / away) * out * 110;
      let ay = (dx / away) * 45 + (dy / away) * out * 110;
      ax += (eye.x - middle.x) * 2;
      ay += (eye.y - middle.y) * 2;
      ax += 60 * Math.sin(time * one.pace[0]! * 1.7 + one.phase[0]!);
      ay += 60 * Math.cos(time * one.pace[1]! * 1.7 + one.phase[1]!);
      let seen = 0;
      let vx = 0;
      let vy = 0;
      fish.forEach((other, j) => {
        if (i === j) return;
        const gap = Math.hypot(one.x - other.x, one.y - other.y) || 1;
        if (gap < ELBOW) {
          ax += ((one.x - other.x) / gap) * (ELBOW - gap) * 10;
          ay += ((one.y - other.y) / gap) * (ELBOW - gap) * 10;
        }
        if (gap < SIGHT) {
          seen += 1;
          vx += other.vx;
          vy += other.vy;
        }
      });
      if (seen) {
        ax += (vx / seen - one.vx) * 0.5;
        ay += (vy / seen - one.vy) * 0.5;
      }
      for (const [a, b] of links) {
        if (a !== i && b !== i) continue;
        const other = fish[a === i ? b : a]!;
        const gap = Math.hypot(other.x - one.x, other.y - one.y) || 1;
        const stretch = Math.max(0, gap - 110);
        ax += ((other.x - one.x) / gap) * stretch * 0.7;
        ay += ((other.y - one.y) / gap) * stretch * 0.7;
      }
      return { ax, ay };
    });
    fish.forEach((one, i) => {
      one.vx += pulls[i]!.ax * dt;
      one.vy += pulls[i]!.ay * dt;
      const speed = Math.hypot(one.vx, one.vy) || 1;
      const kept = Math.min(FASTEST, Math.max(SLOWEST, speed)) / speed;
      one.vx *= kept;
      one.vy *= kept;
      one.x += one.vx * dt;
      one.y += one.vy * dt;
    });
  }
  // Averaged over half a second, which takes the knocks out of the turns.
  const reach = Math.round(fps / 4);
  return path.map((now, frame) => {
    const near = path.slice(Math.max(0, frame - reach), frame + reach + 1);
    return now.map((_, i) => ({
      x: near.reduce((sum, at) => sum + at[i]!.x, 0) / near.length,
      y: near.reduce((sum, at) => sum + at[i]!.y, 0) / near.length,
    }));
  });
}

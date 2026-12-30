import { easeInOutCubic } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/blend";

/** How far `t` is through the stretch from `from` to `to`, 0 to 1. */
export const during = (t: number, from: number, to: number): number =>
  Math.min(1, Math.max(0, (t - from) / (to - from)));

/** `during`, starting and ending gently. */
export const eased = (t: number, from: number, to: number): number =>
  easeInOutCubic(during(t, from, to));

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

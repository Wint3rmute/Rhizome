// The cinematic presentation options of one page: the tilt, spin, scale and
// slab are the page's own, while `enabled` is the app-wide switch (see
// CinematicState.svelte.ts), so flipping it anywhere tilts every page.
import {
  getCinematicEnabled,
  setCinematicEnabled,
} from "../../../../../CinematicState.svelte";
import { DEFAULT_CINEMATIC, type CinematicOptions } from "./cinematic";

export function createCinematicOptions(): CinematicOptions {
  let rotateX = $state(DEFAULT_CINEMATIC.rotateX);
  let rotateZ = $state(DEFAULT_CINEMATIC.rotateZ);
  let scale = $state(DEFAULT_CINEMATIC.scale);
  let depth = $state(DEFAULT_CINEMATIC.depth);
  let slabOpacity = $state(DEFAULT_CINEMATIC.slabOpacity);
  return {
    get enabled() {
      return getCinematicEnabled();
    },
    set enabled(value: boolean) {
      setCinematicEnabled(value);
    },
    get rotateX() {
      return rotateX;
    },
    set rotateX(value: number) {
      rotateX = value;
    },
    get rotateZ() {
      return rotateZ;
    },
    set rotateZ(value: number) {
      rotateZ = value;
    },
    get scale() {
      return scale;
    },
    set scale(value: number) {
      scale = value;
    },
    get depth() {
      return depth;
    },
    set depth(value: number) {
      depth = value;
    },
    get slabOpacity() {
      return slabOpacity;
    },
    set slabOpacity(value: number) {
      slabOpacity = value;
    },
  };
}

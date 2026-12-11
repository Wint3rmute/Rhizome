// Pure state rules for the Overview's view gallery, kept apart from the
// component so they can be unit tested.

/** How long each view stays up before the gallery moves on. */
export const GALLERY_INTERVAL_MS = 12000;

/** The index `delta` steps away from `index`, wrapping around `count` views. */
export function stepGallery(
  index: number,
  delta: number,
  count: number,
): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}

/**
 * Whether the gallery advances on its own. It holds while the user has
 * stopped it, while the pointer or keyboard focus is on its picture (so a view
 * being read never slides away), under reduced motion (nothing moves by
 * itself), and when there is only one view.
 */
export function galleryAutoplays(state: {
  playing: boolean;
  paused: boolean;
  reducedMotion: boolean;
  count: number;
}): boolean {
  return (
    state.playing && !state.paused && !state.reducedMotion && state.count > 1
  );
}

import type { PageLoad } from "./$types";

// A step link names the Flow and step by label
// (`/flows/mission-signal-check/sensor-input`), so inserting a step before it
// keeps the link working. One route with an optional step serves the Flow's
// first step too, and lets a step change reuse the player instead of tearing
// the canvas down (the camera tweens between views).
export const load: PageLoad = ({ params }) => ({
  flow: params.flow,
  step: params.step,
});

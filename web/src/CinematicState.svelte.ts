// Shared, app-wide "cinematic mode" switch — the isometric tilt of diagrams
// on Overview, Modeling, Inventory and Flows. A module-only file following
// the pattern of TransitionState.svelte.ts: any component reads or flips it
// without prop-drilling, and it is remembered across reloads.
import { safeGetItem, safeSetItem } from "./safeStorage";

export const CINEMATIC_STORAGE_KEY = "rhizome-cinematic-mode";

let enabled = $state(safeGetItem(CINEMATIC_STORAGE_KEY) === "true");

/** Whether diagrams are drawn in the cinematic tilt. */
export function getCinematicEnabled(): boolean {
  return enabled;
}

export function setCinematicEnabled(value: boolean): void {
  enabled = value;
  safeSetItem(CINEMATIC_STORAGE_KEY, String(value));
}

export function toggleCinematic(): void {
  setCinematicEnabled(!enabled);
}

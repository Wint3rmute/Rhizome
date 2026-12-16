// A tiny cross-component signal for opening the palette.
//
// The navbar's palette button lives in the root layout while the palette
// itself mounts in the project layout — no props cross that boundary, so
// the two rendezvous here, exactly as the guided tour's trigger and host do
// (see ./tour/tourRequest.svelte.ts).
//
// The host only exists inside a project, so this deliberately carries no
// "which list" or "which palette" — there is one, and it lists everything.
// It does name its target project, for the same reason the tour's request
// does: a request left over from a project you have since left must not
// ambush the next one you open.
let pendingProjectId = $state<string | null>(null);

/** Consume the click once, even if the project layout later remounts. */
export function takePaletteRequest(): string | null {
  const target = pendingProjectId;
  if (target !== null) pendingProjectId = null;
  return target;
}

/** Asks a project's palette to open. */
export function requestPalette(projectId: string): void {
  pendingProjectId = projectId;
}

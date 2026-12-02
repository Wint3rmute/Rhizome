// A tiny cross-component signal for toggling cinematic mode.
//
// The palette mounts in the project layout while the cinematic state lives
// in ModelingPage — no props cross that boundary, so the two rendezvous
// here, exactly as settings/palette requests do (see
// ./settingsRequest.svelte.ts and ./paletteRequest.svelte.ts).
//
// It names its target project, like the palette request: a request left
// over from a project since left must not ambush the next one opened.
const request = $state({
  generation: 0,
  projectId: null as string | null,
});

export function getCinematicRequest(): {
  readonly generation: number;
  readonly projectId: string | null;
} {
  return request;
}

/** Asks a project's modeling page to flip cinematic mode. */
export function requestCinematicToggle(projectId: string): void {
  request.projectId = projectId;
  request.generation += 1;
}

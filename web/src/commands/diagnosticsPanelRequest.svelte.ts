// A tiny cross-component signal for expanding or collapsing the diagnostics
// panel (the list that opens above the bottom status bar when it is clicked).
//
// The palette mounts in the project layout while the panel's open state lives
// inside DiagnosticsStatusBar — no props cross that boundary, so the two
// rendezvous here, exactly as settings/cinematic requests do (see
// ./settingsRequest.svelte.ts and ./cinematicRequest.svelte.ts).
//
// There is one bar per open project, so a bare generation bump is the whole
// request. A bar records the generation it was created at, so a request raised
// before it mounted is never replayed.
const request = $state({
  generation: 0,
});

export function getDiagnosticsPanelRequest(): {
  readonly generation: number;
} {
  return request;
}

/** Asks the status bar to expand its diagnostics panel, or collapse it. */
export function requestDiagnosticsPanelToggle(): void {
  request.generation += 1;
}

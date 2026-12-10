// A tiny cross-component signal for opening the keyboard shortcuts help.
//
// The help modal lives in Navbar (root layout) while the command palette
// mounts in the project layout — no props cross that boundary, so the two
// rendezvous here, exactly as settings does (see ./settingsRequest.svelte.ts).
// The help is global, so the request is a bare generation bump.
const request = $state({
  generation: 0,
});

export function getShortcutsHelpRequest(): {
  readonly generation: number;
} {
  return request;
}

/** Asks the navbar to open the keyboard shortcuts help. */
export function requestShortcutsHelp(): void {
  request.generation += 1;
}

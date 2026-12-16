// The navbar targets the mounted palette. Null means application search;
// undefined means no pending click. Never replay a click on remount.
let pending = $state<string | null>();

export function requestPalette(projectId: string | null): void {
  pending = projectId;
}

export function takePaletteRequest(): string | null | undefined {
  const target = pending;
  pending = undefined;
  return target;
}

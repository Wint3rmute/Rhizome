// The project layout hosts the palette. Modeling owns the toolbar state.
let request = $state.raw<{ projectId: string } | null>(null);

export function requestShowThreads(projectId: string): void {
  request = { projectId };
}

export function getShowThreadsRequest() {
  return request;
}

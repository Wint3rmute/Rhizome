// The project layout hosts the palette. Modeling owns the sidebar state.
let request = $state.raw<{ projectId: string } | null>(null);

export function requestThreadsSidebarToggle(projectId: string): void {
  request = { projectId };
}

export function getThreadsSidebarRequest() {
  return request;
}

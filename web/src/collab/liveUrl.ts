// Where a tab opens its live socket (see `projectLock.svelte.ts`).

/** The socket address of `serverUrl` (`/` means this page's origin). */
export function liveUrl(serverUrl: string): string {
  const base =
    typeof location === "undefined" ? "http://localhost/" : location.href;
  const { protocol, host, pathname } = new URL(serverUrl, base);
  const scheme = protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${host}${pathname.replace(/\/+$/, "")}/api/live`;
}

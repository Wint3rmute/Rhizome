// Client-side VFS telemetry, reported to Sentry as custom metrics.
//
// The store calls `reportVfsSizeBytes` after every persisted mutation with
// the byte size of what it saved: the whole VFS blob in browser-only mode
// (./vfsStore.ts), or the saved project's files on a server
// (./serverStore.ts). Sentry's Metrics explorer then shows how saves grow
// over time: the early warning for when one save gets too big.
//
// Browser only: this module is imported solely by the browser composition
// root (ProjectState.svelte). Without a DSN the SDK is never initialized
// and the call below is a no-op (the SDK drops metrics with no client).
import * as Sentry from "@sentry/sveltekit";

/** Name of the VFS size gauge in Sentry's Metrics explorer. */
export const VFS_SIZE_METRIC = "vfs.size";

/**
 * Reports the size of the latest save, in bytes. A gauge (not a
 * distribution): each report replaces the previous value, so the chart reads
 * as "how big is a save right now".
 */
export function reportVfsSizeBytes(bytes: number): void {
  Sentry.metrics.gauge(VFS_SIZE_METRIC, bytes, { unit: "byte" });
}

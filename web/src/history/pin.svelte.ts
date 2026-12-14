// The past state the open project is shown at, shared app-wide (proposal
// 0007, task 0007.6). The project layout sets it from the page's
// `?revision=` / `?baseline=` query; the navbar keeps it on its links, and
// the lock (../collab/projectLock.svelte.ts) turns every editor read-only
// while it is set.
import type { Pin } from "./history";

class ProjectPin {
  /** The pinned state, or null for the newest revision. */
  pin: Pin | null = $state(null);
}

export const projectPin = new ProjectPin();

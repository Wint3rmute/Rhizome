// Whether this build of the app belongs to a rhizome server.
//
// `VITE_RHIZOME_BACKEND` is the one place that says so, fixed at build time:
//   - "server": the app is served by a rhizome server and keeps its projects
//     there. A server that does not answer is an outage, never a reason to
//     keep projects somewhere else.
//   - "none": browser-only. The app never asks for a server.
// `vite build` refuses to run without it (see vite.config.ts); the dev server,
// Storybook and Vitest count as browser-only unless told otherwise.

/** What a build can expect to run against. */
export type Backend = "server" | "none";

/** Reads the build setting; null when it is neither of the two values. */
export function parseBackend(value: string | undefined): Backend | null {
  return value === "server" || value === "none" ? value : null;
}

/** What this build runs against. */
export const BACKEND: Backend =
  parseBackend(import.meta.env.VITE_RHIZOME_BACKEND as string | undefined) ??
  "none";

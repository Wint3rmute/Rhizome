// Which kind of server the app runs against, if any (proposal 0007).
//
// Every rhizome server answers `GET /api/instance` with
// `{ mode, features, loginProviders }`. No answer means browser-only mode,
// where every project stays in this browser: a failed request, any other
// status, or a body that is not the server's JSON (a static host, or the dev
// server, answers with the app's own HTML).
//
// Detected once per page: the root layout waits for it before rendering, so
// everything below can read `currentInstance()` synchronously.
import { z } from "zod";

/** The kinds of instance: no server, or a server in one of its modes. */
export type InstanceMode = "browser" | "folder" | "database";

export interface Instance {
  mode: InstanceMode;
  /** Optional server features that are switched on. */
  features: string[];
  /** The ways to sign in; empty without accounts. */
  loginProviders: unknown[];
}

/** The instance without a server. */
export const BROWSER_INSTANCE: Instance = {
  mode: "browser",
  features: [],
  loginProviders: [],
};

const InstanceSchema = z.object({
  mode: z.enum(["folder", "database"]),
  features: z.array(z.string()).catch([]),
  loginProviders: z.array(z.unknown()).catch([]),
});

// The subset of fetch detection needs, so tests can pass a plain function.
type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/** Asks the page's own origin which instance it is. Never throws. */
export async function detectInstance(
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): Promise<Instance> {
  try {
    const response = await fetchImpl("/api/instance", {
      headers: { accept: "application/json" },
    });
    if (!response.ok) return BROWSER_INSTANCE;
    const parsed = InstanceSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : BROWSER_INSTANCE;
  } catch {
    return BROWSER_INSTANCE;
  }
}

let detection: Promise<Instance> | null = null;
let detected: Instance | null = null;

/** The instance this page runs against, detected on first use. */
export function getInstance(): Promise<Instance> {
  detection ??= detectInstance().then((instance) => {
    detected = instance;
    return instance;
  });
  return detection;
}

/** The detected instance, or null until detection has settled. */
export function currentInstance(): Instance | null {
  return detected;
}

/** Test/story seam: replaces the detected instance (null forgets it). */
export function setInstance(instance: Instance | null): void {
  detected = instance;
  detection = instance === null ? null : Promise.resolve(instance);
}

/** Whether the page talks to a server (folder or database mode). */
export function isServerInstance(instance: Instance | null): boolean {
  return instance !== null && instance.mode !== "browser";
}

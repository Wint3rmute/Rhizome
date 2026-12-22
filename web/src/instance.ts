// Which kind of server the app runs against, if any (proposal 0007).
//
// The build says whether there is a server at all (./backend.ts). When there
// is, it answers `GET /api/instance` with `{ mode, features, loginProviders }`.
// While it does not, the app shows that it cannot reach its server
// (components/ServerUnreachable.svelte) instead of the projects.
//
// Detected once per page: the root layout waits for it before rendering, so
// everything below can read `currentInstance()` synchronously.
import { z } from "zod";
import { BACKEND, type Backend } from "./backend";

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

/** How long the server may take to say what it is. */
const INSTANCE_TIMEOUT_MS = 10_000;

/** Thrown when the server this build belongs to does not answer as one. */
export class ServerUnreachableError extends Error {
  constructor(options?: ErrorOptions) {
    super("The Rhizome server is not answering", options);
    this.name = "ServerUnreachableError";
  }
}

/**
 * Which instance the page runs against. A browser-only build knows without
 * asking; any other asks the page's own origin, and throws
 * `ServerUnreachableError` unless a rhizome server answers.
 */
export async function detectInstance(
  backend: Backend = BACKEND,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): Promise<Instance> {
  if (backend === "none") return BROWSER_INSTANCE;
  let answer: unknown;
  try {
    const response = await fetchImpl("/api/instance", {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(INSTANCE_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    answer = await response.json();
  } catch (cause) {
    throw new ServerUnreachableError({ cause });
  }
  const parsed = InstanceSchema.safeParse(answer);
  if (!parsed.success)
    throw new ServerUnreachableError({ cause: parsed.error });
  return parsed.data;
}

let detection: Promise<Instance> | null = null;
let detected: Instance | null = null;

/**
 * The instance this page runs against, detected on first use. A failed
 * detection is not kept: the next call asks again.
 */
export function getInstance(): Promise<Instance> {
  detection ??= detectInstance().then(
    (instance) => {
      detected = instance;
      return instance;
    },
    (error: unknown) => {
      detection = null;
      throw error;
    },
  );
  return detection;
}

/** The detected instance, or null until detection has settled. */
export function currentInstance(): Instance | null {
  return detected;
}

/** Whether the page talks to a server (folder or database mode). */
export function isServerInstance(instance: Instance | null): boolean {
  return instance !== null && instance.mode !== "browser";
}

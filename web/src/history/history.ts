// A project's history (proposal 0007, task 0007.6). Database mode only.
//
//   GET  /api/projects/{p}/revisions?before=&limit=   revisions, newest first
//   POST /api/projects/{p}/revisions/{n}/restore      revision n as a new one
//   GET  /api/projects/{p}/files?revision=|baseline=  the tree at that state
//   GET  /api/projects/{p}/baselines                  named, frozen revisions
//   POST /api/projects/{p}/baselines                  create one (Editors)
//   DELETE /api/projects/{p}/baselines/{slug}         delete one (Owners)
//
// Every project page can show a past state: `?revision=<n>` or
// `?baseline=<slug>` in its URL "pins" the project there, read-only (see
// ./pin.svelte.ts). The helpers below read and write that query.
//
// Deliberately DOM free, like ../account: everything goes through an
// injectable `fetch`, so stories and tests run it against a fake server.
import { z } from "zod";
import { identityHeaders } from "../collab/identity";
import { projectParams } from "../vfs/projectId";
import type { FetchLike } from "../vfs/vfsStore";
import { AccountRequestError, reasonOf } from "../account/account";
import { ModelDiffSchema } from "./modelDiff";

const ActorSchema = z.object({
  handle: z.string(),
  displayName: z.string(),
});

const FilesSchema = z.object({
  added: z.array(z.string()).optional(),
  changed: z.array(z.string()).optional(),
  removed: z.array(z.string()).optional(),
});

const RevisionSchema = z.object({
  number: z.number(),
  createdAt: z.string(),
  author: ActorSchema.nullable(),
  authorName: z.string(),
  via: z.enum(["web", "mcp", "cli", "system"]),
  agent: z.boolean(),
  client: z.string().nullable(),
  hold: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
  /** What the save changed in model terms, worked out by the server. */
  modelDiff: ModelDiffSchema,
});

/** One revision of a project: one save. */
export type Revision = z.infer<typeof RevisionSchema>;

const RevisionsSchema = z.object({
  revisions: z.array(RevisionSchema),
  next: z.number().nullable(),
});

/** A page of revisions, newest first; `next` reads the older ones. */
export type RevisionsPage = z.infer<typeof RevisionsSchema>;

const BaselineSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  revision: z.number(),
  author: ActorSchema.nullable(),
  createdAt: z.string(),
});

/** A named, frozen revision, such as a design review's. */
export type Baseline = z.infer<typeof BaselineSchema>;

const BaselinesSchema = z.object({ baselines: z.array(BaselineSchema) });

const PastFilesSchema = z.object({
  revision: z.number(),
  baseline: BaselineSchema.nullable(),
  files: z.array(
    z.object({ path: z.string(), content: z.string().optional() }),
  ),
});

/** A project's tree at a past state. */
export type PastFiles = z.infer<typeof PastFilesSchema>;

/** What reading a pin needs of a query (`URLSearchParams`, read-only too). */
export interface QueryReader {
  get(name: string): string | null;
}

/** A past state a page can be pinned to. */
export type Pin =
  { kind: "revision"; revision: number } | { kind: "baseline"; slug: string };

/** The pin a URL's query names (`?revision=12`, `?baseline=pdr`), if any. */
export function pinFromSearch(search: QueryReader): Pin | null {
  const baseline = search.get("baseline");
  if (baseline !== null && baseline !== "") {
    return { kind: "baseline", slug: baseline };
  }
  const revision = Number(search.get("revision") ?? "");
  if (Number.isInteger(revision) && revision > 0) {
    return { kind: "revision", revision };
  }
  return null;
}

/** `revision=12` or `baseline=pdr`, without the `?`; "" for no pin. */
export function pinQuery(pin: Pin | null): string {
  if (pin === null) return "";
  return pin.kind === "revision"
    ? `revision=${String(pin.revision)}`
    : `baseline=${encodeURIComponent(pin.slug)}`;
}

/** `?revision=12`, or "" for no pin: what links keep while pinned. */
export function pinSearch(pin: Pin | null): string {
  const query = pinQuery(pin);
  return query === "" ? "" : `?${query}`;
}

/** Whether two pins name the same state. */
export function samePin(a: Pin | null, b: Pin | null): boolean {
  return pinQuery(a) === pinQuery(b);
}

/** A string field of a revision's details, or "". */
function detail(revision: Revision, key: string): string {
  const value = revision.details[key];
  return typeof value === "string" ? value : "";
}

/** What a save did, in a few words: its undo label, MCP tool or op. */
export function revisionLabel(revision: Revision): string {
  const restored = revision.details.restoredFrom;
  if (typeof restored === "number") {
    return `Restored revision ${String(restored)}`;
  }
  const label = detail(revision, "label");
  if (label !== "") return label;
  const tool = detail(revision, "tool");
  if (tool !== "") return tool.replaceAll("_", " ");
  return revision.number === 1 ? "Created the project" : "Saved";
}

/** The files a save added, changed and removed. */
export function revisionFiles(revision: Revision): {
  added: string[];
  changed: string[];
  removed: string[];
} {
  const parsed = FilesSchema.safeParse(revision.details.files);
  const files = parsed.success ? parsed.data : {};
  return {
    added: files.added ?? [],
    changed: files.changed ?? [],
    removed: files.removed ?? [],
  };
}

/** One editing session: consecutive revisions saved under one lock hold. */
export interface RevisionGroup {
  /** The newest revision's number, a stable key. */
  key: number;
  /** Newest first. */
  revisions: Revision[];
}

/**
 * Groups revisions (newest first) into editing sessions: consecutive saves
 * under the same lock hold read as one. A revision without a hold (saved
 * before holds existed) stands alone.
 */
export function groupRevisions(revisions: Revision[]): RevisionGroup[] {
  const groups: RevisionGroup[] = [];
  for (const revision of revisions) {
    const last = groups.at(-1);
    const previous = last?.revisions.at(-1);
    if (
      last !== undefined &&
      previous !== undefined &&
      revision.hold !== null &&
      previous.hold === revision.hold &&
      previous.author?.handle === revision.author?.handle
    ) {
      last.revisions.push(revision);
    } else {
      groups.push({ key: revision.number, revisions: [revision] });
    }
  }
  return groups;
}

/** Options for `HistoryClient`; every one has a browser default. */
export interface HistoryClientOptions {
  fetch?: FetchLike;
  /** The identity headers sent with every request (tab, name, CSRF). */
  headers?: () => Record<string, string>;
}

/** What creating a baseline takes. */
export interface NewBaseline {
  name: string;
  description?: string;
  /** The revision to pin; the newest when left out. */
  revision?: number;
}

/** Reads and changes a project's history on the page's own server. */
export class HistoryClient {
  private readonly fetchImpl: FetchLike;
  private readonly headers: () => Record<string, string>;

  constructor(opts: HistoryClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.headers = opts.headers ?? identityHeaders;
  }

  /** `/api/projects/<namespace>/<slug>`. */
  private projectPath(projectId: string): string {
    const { namespace, project } = projectParams(projectId);
    return `/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}`;
  }

  /** Sends `method url` (with a JSON `body`, if any); throws a refusal. */
  private async request(
    method: string,
    url: string,
    body?: unknown,
  ): Promise<Response> {
    const response = await this.fetchImpl(url, {
      method,
      headers:
        body === undefined
          ? this.headers()
          : { "content-type": "application/json", ...this.headers() },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      throw new AccountRequestError(await reasonOf(response), response.status);
    }
    return response;
  }

  /** The JSON answer to `method url`, checked against `schema`. */
  private async send<T>(
    method: string,
    url: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    const response = await this.request(method, url, body);
    return schema.parse(await response.json());
  }

  /** A page of `projectId`'s revisions, newest first. */
  async revisions(
    projectId: string,
    query: { before?: number | null; limit?: number } = {},
  ): Promise<RevisionsPage> {
    const params = new URLSearchParams();
    if (query.before !== undefined && query.before !== null) {
      params.set("before", String(query.before));
    }
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    const search = params.size === 0 ? "" : `?${params.toString()}`;
    const url = `${this.projectPath(projectId)}/revisions${search}`;
    return this.send("GET", url, RevisionsSchema);
  }

  /** The project's tree at `pin`, with the revision it resolved to. */
  async filesAt(projectId: string, pin: Pin): Promise<PastFiles> {
    const url = `${this.projectPath(projectId)}/files?${pinQuery(pin)}`;
    return this.send("GET", url, PastFilesSchema);
  }

  /** Saves revision `revision`'s content as a new revision. */
  async restore(projectId: string, revision: number): Promise<string> {
    const url = `${this.projectPath(projectId)}/revisions/${String(revision)}/restore`;
    const schema = z.object({ version: z.string() });
    return (await this.send("POST", url, schema)).version;
  }

  /** The project's baselines, newest revision first. */
  async baselines(projectId: string): Promise<Baseline[]> {
    const url = `${this.projectPath(projectId)}/baselines`;
    return (await this.send("GET", url, BaselinesSchema)).baselines;
  }

  /** Creates a baseline. */
  async createBaseline(
    projectId: string,
    baseline: NewBaseline,
  ): Promise<Baseline> {
    const url = `${this.projectPath(projectId)}/baselines`;
    return this.send("POST", url, BaselineSchema, {
      name: baseline.name,
      description: baseline.description ?? "",
      ...(baseline.revision !== undefined && { revision: baseline.revision }),
    });
  }

  /** Deletes the baseline with `slug`. */
  async deleteBaseline(projectId: string, slug: string): Promise<void> {
    const url = `${this.projectPath(projectId)}/baselines/${encodeURIComponent(slug)}`;
    await this.request("DELETE", url);
  }
}

/** The query keys a pin is written with. */
const PIN_KEYS = ["revision", "baseline"] as const;

/** `url`'s path, query and hash without the pin: the same page at the newest. */
export function latestHref(url: {
  pathname: string;
  search: string;
  hash: string;
}): string {
  const search = new URLSearchParams(url.search);
  for (const key of PIN_KEYS) search.delete(key);
  const query = search.toString();
  return `${url.pathname}${query === "" ? "" : `?${query}`}${url.hash}`;
}

/** The pin `compareRevision=` / `compareBaseline=` names: what Code diffs against. */
export function comparePinFromSearch(search: QueryReader): Pin | null {
  const renamed = new URLSearchParams();
  const revision = search.get("compareRevision");
  const baseline = search.get("compareBaseline");
  if (revision !== null) renamed.set("revision", revision);
  if (baseline !== null) renamed.set("baseline", baseline);
  return pinFromSearch(renamed);
}

/** `compareRevision=12` or `compareBaseline=pdr`; "" for no pin. */
export function compareQuery(pin: Pin | null): string {
  if (pin === null) return "";
  return pin.kind === "revision"
    ? `compareRevision=${String(pin.revision)}`
    : `compareBaseline=${encodeURIComponent(pin.slug)}`;
}

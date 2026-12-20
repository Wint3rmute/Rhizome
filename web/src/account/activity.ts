// What happened to a project, and on the whole instance (proposal 0007,
// task 0007.5). Database mode only.
//
//   GET /api/projects/{p}/activity?before=&limit=   a project's feed
//   GET /api/admin/events?before=&limit=&kind=      the audit trail (admins)
//
// The server groups a project's saves into editing sessions: consecutive
// saves by one person under one lock hold read as one entry. Everything
// else (renames, moves, visibility, membership) stays one entry each.
//
// Deliberately DOM free, like ./account: everything goes through an
// injectable `fetch`, so stories and tests run it against a fake server.
import { z } from "zod";
import { identityHeaders } from "../collab/identity";
import { projectParams } from "../vfs/projectId";
import type { FetchLike } from "../vfs/vfsStore";
import { AccountRequestError, reasonOf } from "./account";
import { ChangeCountsSchema, ModelChangeSchema } from "../history/modelDiff";

const ActorSchema = z.object({
  handle: z.string(),
  displayName: z.string(),
});

/** Who acted. */
export type EventActor = z.infer<typeof ActorSchema>;

const ViaSchema = z.enum(["web", "mcp", "cli", "system"]);

/** How a change was made. */
export type Via = z.infer<typeof ViaSchema>;

const EventSchema = z.object({
  id: z.number(),
  at: z.string(),
  kind: z.string(),
  actor: ActorSchema.nullable(),
  via: ViaSchema,
  agent: z.boolean(),
  client: z.string().nullable(),
  token: z.string().nullable(),
  project: z.string().nullable(),
  group: z.string().nullable(),
  revision: z.number().nullable(),
  payload: z.record(z.string(), z.unknown()),
});

/** One recorded event. */
export type AuditEvent = z.infer<typeof EventSchema>;

const EditsSchema = z.object({
  type: z.literal("edits"),
  actor: ActorSchema.nullable(),
  via: ViaSchema,
  agent: z.boolean(),
  client: z.string().nullable(),
  from: z.string(),
  to: z.string(),
  firstRevision: z.number().nullable(),
  lastRevision: z.number().nullable(),
  saves: z.number(),
  created: z.boolean(),
  labels: z.array(z.string()),
  /** What the saves changed in model terms, summed over the session. */
  changes: ChangeCountsSchema,
  /** The first of those changes, oldest first; `changes` counts them all. */
  highlights: z.array(ModelChangeSchema),
  firstEvent: z.number(),
  lastEvent: z.number(),
});

/** Consecutive saves by one person under one lock hold. */
export type EditSession = z.infer<typeof EditsSchema>;

const EntrySchema = z.discriminatedUnion("type", [
  EditsSchema,
  EventSchema.extend({ type: z.literal("event") }),
]);

/** One entry of a project's activity feed. */
export type ActivityEntry = z.infer<typeof EntrySchema>;

const ActivitySchema = z.object({
  entries: z.array(EntrySchema),
  next: z.number().nullable(),
});

/** A page of a project's activity feed, newest first. */
export type ActivityPage = z.infer<typeof ActivitySchema>;

const TrailSchema = z.object({
  events: z.array(EventSchema),
  next: z.number().nullable(),
});

/** Which page to read: everything older than `before`, `limit` at a time. */
export interface PageQuery {
  before?: number | null;
  limit?: number;
}

/** Options for `ActivityClient`; every one has a browser default. */
export interface ActivityClientOptions {
  fetch?: FetchLike;
  /** The identity headers sent with every request (tab, name, CSRF). */
  headers?: () => Record<string, string>;
}

/** `?before=&limit=&…` for `query`, plus `extra`, without empty values. */
function searchOf(query: PageQuery, extra: Record<string, string> = {}) {
  const params = new URLSearchParams();
  if (query.before !== undefined && query.before !== null) {
    params.set("before", String(query.before));
  }
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  for (const [key, value] of Object.entries(extra)) {
    if (value !== "") params.set(key, value);
  }
  const search = params.toString();
  return search === "" ? "" : `?${search}`;
}

/** Reads the activity feed and the audit trail from the page's own server. */
export class ActivityClient {
  private readonly fetchImpl: FetchLike;
  private readonly headers: () => Record<string, string>;

  constructor(opts: ActivityClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.headers = opts.headers ?? identityHeaders;
  }

  private async get<T>(url: string, schema: z.ZodType<T>): Promise<T> {
    const response = await this.fetchImpl(url, { headers: this.headers() });
    if (!response.ok) {
      throw new AccountRequestError(await reasonOf(response), response.status);
    }
    return schema.parse(await response.json());
  }

  /** A page of `projectId`'s activity feed. */
  async projectActivity(
    projectId: string,
    query: PageQuery = {},
  ): Promise<ActivityPage> {
    const { namespace, project } = projectParams(projectId);
    const path = `/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}/activity`;
    return this.get(`${path}${searchOf(query)}`, ActivitySchema);
  }

  /**
   * Deletes feed entry `eventId` of `projectId` (owners and admins only;
   * saves cannot be deleted).
   */
  async deleteEvent(projectId: string, eventId: number): Promise<void> {
    const { namespace, project } = projectParams(projectId);
    const url = `/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}/activity/${String(eventId)}`;
    const response = await this.fetchImpl(url, {
      method: "DELETE",
      headers: this.headers(),
    });
    if (!response.ok) {
      throw new AccountRequestError(await reasonOf(response), response.status);
    }
  }

  /** A page of the instance's audit trail; `kind` keeps one prefix. */
  async auditTrail(query: PageQuery & { kind?: string } = {}) {
    const { kind = "", ...page } = query;
    return this.get(
      `/api/admin/events${searchOf(page, { kind })}`,
      TrailSchema,
    );
  }
}

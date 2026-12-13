// The trash of a rhizome server in database mode (proposal 0007): deleting a
// project moves it here, where it keeps its address until it is restored or
// deleted for good. Folder mode deletes for good and browser-only mode has no
// server, so only the database instance shows it.
//
//   GET    /api/trash                           list, most recently deleted first
//   POST   /api/trash/{namespace}/{slug}/restore
//   DELETE /api/trash/{namespace}/{slug}          delete for good
import { z } from "zod";
import { identityHeaders } from "../collab/identity";
import { ProjectSchema, type Project } from "./types";
import { projectParams } from "./projectId";
import type { FetchLike } from "./vfsStore";

/** A project in the trash: the project as it was, and when it was deleted. */
export interface TrashedProject extends Project {
  deletedAt: string;
}

const TrashedProjectSchema = ProjectSchema.extend({ deletedAt: z.string() });

const TrashSchema = z.object({ projects: z.array(z.unknown()) });

/** Options for `TrashClient`; every one has a browser default. */
export interface TrashClientOptions {
  fetch?: FetchLike;
  /** The identity headers sent with every request (tab and display name). */
  headers?: () => Record<string, string>;
}

/** Reads and empties the trash of the page's own server. */
export class TrashClient {
  private readonly fetchImpl: FetchLike;
  private readonly headers: () => Record<string, string>;

  constructor(opts: TrashClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.headers = opts.headers ?? identityHeaders;
  }

  /** The projects in the trash, most recently deleted first. */
  async list(): Promise<TrashedProject[]> {
    const response = await this.fetchImpl("/api/trash", {
      headers: this.headers(),
    });
    if (!response.ok) {
      throw new Error(`Trash listing failed (HTTP ${String(response.status)})`);
    }
    const body = TrashSchema.safeParse(await response.json());
    if (!body.success) return [];
    // Entries the app cannot read are left out rather than failing the list.
    return body.data.projects.flatMap((raw) => {
      const parsed = TrashedProjectSchema.safeParse(raw);
      return parsed.success ? [parsed.data] : [];
    });
  }

  /** Takes `id` out of the trash, as it was when it was deleted. */
  async restore(id: string): Promise<void> {
    await this.send("POST", `${trashUrl(id)}/restore`, "Restore");
  }

  /** Deletes `id` for good, with its history: its address is free again. */
  async deleteForGood(id: string): Promise<void> {
    await this.send("DELETE", trashUrl(id), "Delete");
  }

  private async send(method: string, url: string, what: string) {
    const response = await this.fetchImpl(url, {
      method,
      headers: this.headers(),
    });
    if (!response.ok) {
      throw new Error(`${what} failed (HTTP ${String(response.status)})`);
    }
  }
}

/** The trash route of project `id` (`namespace/slug`). */
function trashUrl(id: string): string {
  const { namespace, project } = projectParams(id);
  return `/api/trash/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}`;
}

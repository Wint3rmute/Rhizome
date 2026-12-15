// Embed links (proposal 0007, task 0007.8). Database mode only.
//
//   GET    /api/projects/{p}/embed-links        the project's links (Editors)
//   POST   /api/projects/{p}/embed-links        make one: { token, link }
//   DELETE /api/projects/{p}/embed-links/{id}   revoke one
//   GET    /api/embed                           what a link shows, read with
//                                               Authorization: Bearer rhz_share_…
//   GET    /api/admin/settings, PATCH …         the switch that turns them off
//
// An embed link lets anyone who has it view one view of a project, also a
// private one, in an iframe on another site. Its token travels after
// `#share=` in the link, so it never reaches the server's logs or a
// `Referer`; the embed page reads it from the fragment and sends it as a
// bearer token (see ../vfs/embedStore.ts). No cookie is involved, so
// third-party cookie blocking does not matter.
//
// Deliberately DOM free, like ../account: everything goes through an
// injectable `fetch`, so stories and tests run it against a fake server.
import { z } from "zod";
import { identityHeaders } from "../collab/identity";
import { projectParams } from "../vfs/projectId";
import type { FetchLike } from "../vfs/vfsStore";
import { AccountRequestError, reasonOf } from "../account/account";

/** What every embed link token starts with. */
export const SHARE_TOKEN_PREFIX = "rhz_share_";

const ActorSchema = z.object({
  handle: z.string(),
  displayName: z.string(),
});

const EmbedLinkSchema = z.object({
  id: z.number(),
  view: z.string(),
  baseline: z.string().nullable(),
  creator: ActorSchema.nullable(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
});

/** An embed link as the project's Editors see it, without its token. */
export type EmbedLink = z.infer<typeof EmbedLinkSchema>;

const LinksSchema = z.object({ links: z.array(EmbedLinkSchema) });

const CreatedSchema = z.object({ token: z.string(), link: EmbedLinkSchema });

/** A link just made, with its token: shown only this once. */
export type CreatedEmbedLink = z.infer<typeof CreatedSchema>;

const EmbedViewSchema = z.object({
  project: z.object({
    id: z.string(),
    namespace: z.string(),
    slug: z.string(),
    name: z.string(),
  }),
  view: z.string(),
  path: z.string(),
  revision: z.number(),
  baseline: z
    .object({ slug: z.string(), name: z.string(), revision: z.number() })
    .nullable(),
  files: z.array(
    z.object({
      path: z.string(),
      content: z.string().optional(),
      updatedAt: z.string().optional(),
    }),
  ),
});

/** What an embed link shows: `main.hcl` and one view's file. */
export type EmbedView = z.infer<typeof EmbedViewSchema>;

const SettingsSchema = z.object({
  settings: z.object({ embedLinks: z.boolean() }),
});

/** The instance settings an admin changes. */
export type InstanceSettings = z.infer<typeof SettingsSchema>["settings"];

/** What making a link takes. */
export interface NewEmbedLink {
  /** The view's label: its file's name without folders and `.hcl`. */
  view: string;
  /** The baseline to show; the newest revision when left out. */
  baseline?: string;
  /** How many days it works; for good when left out. */
  expiresInDays?: number;
}

/** What reading a URL fragment needs (`location.hash`). */
export function shareTokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const token = params.get("share");
  return token?.startsWith(SHARE_TOKEN_PREFIX) === true ? token : null;
}

/**
 * The view label a view file's path (under `views/` or not) stands for:
 * its name without folders and `.hcl`, as the server keys links.
 */
export function viewLabelOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.endsWith(".hcl") ? name.slice(0, -".hcl".length) : name;
}

/**
 * The link to hand out: the embed page's URL (`embedUrl`, absolute) with
 * the token after `#share=`.
 */
export function shareUrl(embedUrl: string, token: string): string {
  const base = embedUrl.split("#")[0] ?? embedUrl;
  return `${base}#share=${token}`;
}

/** The `<iframe>` snippet that embeds `url`. */
export function iframeSnippet(url: string): string {
  return `<iframe src="${url}" width="100%" height="500" style="border: 1px solid #ccc; border-radius: 8px;" allowfullscreen></iframe>`;
}

/** Whether `link` has expired at `now`. */
export function isExpired(link: EmbedLink, now: Date = new Date()): boolean {
  return link.expiresAt !== null && Date.parse(link.expiresAt) <= now.getTime();
}

/** Options for `EmbedLinksClient`; every one has a browser default. */
export interface EmbedLinksClientOptions {
  fetch?: FetchLike;
  /** The identity headers sent with every request (tab, name, CSRF). */
  headers?: () => Record<string, string>;
}

/** Makes, lists and revokes embed links on the page's own server. */
export class EmbedLinksClient {
  private readonly fetchImpl: FetchLike;
  private readonly headers: () => Record<string, string>;

  constructor(opts: EmbedLinksClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.headers = opts.headers ?? identityHeaders;
  }

  /** `/api/projects/<namespace>/<slug>/embed-links`. */
  private linksPath(projectId: string): string {
    const { namespace, project } = projectParams(projectId);
    return `/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}/embed-links`;
  }

  /** Sends `method url` (with a JSON `body`, if any); throws a refusal. */
  private async request(
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = this.headers(),
  ): Promise<Response> {
    const response = await this.fetchImpl(url, {
      method,
      headers:
        body === undefined
          ? headers
          : { "content-type": "application/json", ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      throw new AccountRequestError(await reasonOf(response), response.status);
    }
    return response;
  }

  /** `projectId`'s links that are not revoked, newest first. */
  async links(projectId: string): Promise<EmbedLink[]> {
    const response = await this.request("GET", this.linksPath(projectId));
    return LinksSchema.parse(await response.json()).links;
  }

  /** Makes a link; the answer holds its token, shown only this once. */
  async create(
    projectId: string,
    link: NewEmbedLink,
  ): Promise<CreatedEmbedLink> {
    const response = await this.request(
      "POST",
      this.linksPath(projectId),
      link,
    );
    return CreatedSchema.parse(await response.json());
  }

  /** Revokes link `id`: it stops working at once. */
  async revoke(projectId: string, id: number): Promise<void> {
    await this.request("DELETE", `${this.linksPath(projectId)}/${String(id)}`);
  }

  /**
   * What the link with `token` shows. Sends no cookie-bound identity: the
   * token is the only credential.
   */
  async view(token: string): Promise<EmbedView> {
    const response = await this.request("GET", "/api/embed", undefined, {
      authorization: `Bearer ${token}`,
    });
    return EmbedViewSchema.parse(await response.json());
  }

  /** The instance settings (admins). */
  async settings(): Promise<InstanceSettings> {
    const response = await this.request("GET", "/api/admin/settings");
    return SettingsSchema.parse(await response.json()).settings;
  }

  /** Changes the instance settings (admins) and answers them all. */
  async updateSettings(
    change: Partial<InstanceSettings>,
  ): Promise<InstanceSettings> {
    const response = await this.request("PATCH", "/api/admin/settings", change);
    return SettingsSchema.parse(await response.json()).settings;
  }
}

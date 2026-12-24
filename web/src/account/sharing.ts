// Who may see and edit a project, and the groups that own projects
// (proposal 0007, task 0007.4). Database mode only.
//
// A project is private, internal (every signed-in account) or public, and
// grants people and groups a role: Viewer (reads), Editor (also edits) or
// Owner (also manages). Groups share the handle namespace with users and own
// projects at `/projects/<group>/<slug>`; their owners own those projects,
// their members get the group's default role on them.
//
//   GET    /api/projects?namespace=          the projects someone can see
//   PATCH  /api/projects/{p}                 visibility, namespace (a move)
//   GET    /api/projects/{p}/members         who the project grants a role
//   PUT    /api/projects/{p}/members         grant or change one
//   DELETE /api/projects/{p}/members/{h}     take one back
//   GET    /api/groups                       the caller's groups
//   POST   /api/groups                       create one, owned by the caller
//   GET    /api/groups/{h}                   one group (members for members)
//   PATCH  /api/groups/{h}                   name, default role, handle
//   PUT    /api/groups/{h}/members           add someone or change their role
//   DELETE /api/groups/{h}/members/{user}    take someone out, or leave
//   GET    /api/handles?q=                   users and groups, for pickers
//   GET    /api/handles/{h}                  what a handle names
//
// Deliberately DOM free, like ./account: everything goes through an
// injectable `fetch`, so stories and tests run it against a fake server.
import { z } from "zod";
import { identityHeaders } from "../collab/identity";
import { projectParams } from "../vfs/projectId";
import {
  ProjectSchema,
  RoleSchema,
  type Project,
  type Role,
  type Visibility,
} from "../vfs/types";
import type { FetchLike } from "../vfs/vfsStore";
import { AccountRequestError, AccountSchema, reasonOf } from "./account";

const MemberSchema = z.object({
  kind: z.enum(["user", "group"]),
  handle: z.string(),
  displayName: z.string(),
  role: RoleSchema,
  deactivated: z.boolean(),
});

/** A person or group a project grants a role to. */
export type ProjectMember = z.infer<typeof MemberSchema>;

const MembersSchema = z.object({ members: z.array(MemberSchema) });

const GroupRoleSchema = z.enum(["owner", "member"]);

/** A role in a group: owners manage it, members get its default role. */
export type GroupRole = z.infer<typeof GroupRoleSchema>;

const GroupMemberSchema = z.object({
  user: AccountSchema,
  role: GroupRoleSchema,
});

/** A person in a group. */
export type GroupMember = z.infer<typeof GroupMemberSchema>;

const GroupSchema = z.object({
  handle: z.string(),
  displayName: z.string(),
  defaultRole: RoleSchema,
  createdAt: z.string(),
  yourRole: GroupRoleSchema.nullable(),
  // Only the group's members (and admins) see who else is in it.
  members: z.array(GroupMemberSchema).optional(),
});

/** A group, with the caller's role in it. */
export type Group = z.infer<typeof GroupSchema>;

const GroupsSchema = z.object({ groups: z.array(GroupSchema) });

const GroupMembersSchema = z.object({ members: z.array(GroupMemberSchema) });

const HandleSchema = z.object({
  kind: z.enum(["user", "group"]),
  handle: z.string(),
  displayName: z.string(),
  deactivated: z.boolean(),
});

/** What a handle names: a user or a group. */
export type Handle = z.infer<typeof HandleSchema>;

const HandlesSchema = z.object({ handles: z.array(HandleSchema) });

const ProjectsSchema = z.object({ projects: z.array(ProjectSchema) });

/** Options for `SharingClient`; every one has a browser default. */
export interface SharingClientOptions {
  fetch?: FetchLike;
  /** The identity headers sent with every request (tab, name, CSRF). */
  headers?: () => Record<string, string>;
}

/** `/api/projects/<namespace>/<slug>`, each part encoded. */
function projectPath(projectId: string): string {
  const { namespace, project } = projectParams(projectId);
  return `/api/projects/${encodeURIComponent(namespace)}/${encodeURIComponent(project)}`;
}

/** `/api/groups/<handle>`, encoded. */
function groupPath(handle: string): string {
  return `/api/groups/${encodeURIComponent(handle)}`;
}

/** Talks to the sharing and group routes of the page's own server. */
export class SharingClient {
  private readonly fetchImpl: FetchLike;
  private readonly headers: () => Record<string, string>;

  constructor(opts: SharingClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.headers = opts.headers ?? identityHeaders;
  }

  /** Sends one request and parses its JSON answer with `schema`. */
  private async request<T>(
    method: string,
    url: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    const response = await this.send(method, url, body);
    return schema.parse(await response.json());
  }

  /** Sends one request; throws `AccountRequestError` unless it succeeded. */
  private async send(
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

  // ── Projects ──────────────────────────────────────────────────────────

  /** The projects the caller can see in `namespace`. */
  async projectsIn(namespace: string): Promise<Project[]> {
    const query = new URLSearchParams({ namespace });
    return (await this.request("GET", `/api/projects?${query}`, ProjectsSchema))
      .projects;
  }

  /** The project with `projectId`, as the caller sees it. */
  async project(projectId: string): Promise<Project> {
    return this.request("GET", projectPath(projectId), ProjectSchema);
  }

  /**
   * Where the project that used to live at `projectId` lives now, when it
   * was renamed or moved and the caller can see it; null otherwise. The
   * server answers an old address with a redirect to the new one.
   */
  async movedTo(projectId: string): Promise<string | null> {
    let response: Response;
    try {
      response = await this.fetchImpl(projectPath(projectId), {
        headers: this.headers(),
      });
    } catch {
      return null;
    }
    if (!response.ok) return null;
    const project = ProjectSchema.safeParse(await response.json());
    if (!project.success || project.data.id === projectId) return null;
    return project.data.id;
  }

  /** Changes who may see the project. Owners only. */
  async setVisibility(
    projectId: string,
    visibility: Visibility,
  ): Promise<Project> {
    return this.request("PATCH", projectPath(projectId), ProjectSchema, {
      visibility,
    });
  }

  /**
   * Moves the project to `namespace` (the caller's own or a group they
   * own), keeping its slug; answers it at its new address. Owners only.
   */
  async transfer(projectId: string, namespace: string): Promise<Project> {
    return this.request("PATCH", projectPath(projectId), ProjectSchema, {
      namespace,
    });
  }

  /** The people and groups the project grants roles to. Owners only. */
  async members(projectId: string): Promise<ProjectMember[]> {
    return (
      await this.request(
        "GET",
        `${projectPath(projectId)}/members`,
        MembersSchema,
      )
    ).members;
  }

  /** Grants a user or group `role`, or changes theirs; answers the members. */
  async setMember(
    projectId: string,
    handle: string,
    role: Role,
  ): Promise<ProjectMember[]> {
    return (
      await this.request(
        "PUT",
        `${projectPath(projectId)}/members`,
        MembersSchema,
        { handle, role },
      )
    ).members;
  }

  /** Takes back what the project grants the user or group `handle`. */
  async removeMember(projectId: string, handle: string): Promise<void> {
    await this.send(
      "DELETE",
      `${projectPath(projectId)}/members/${encodeURIComponent(handle)}`,
    );
  }

  // ── Groups ────────────────────────────────────────────────────────────

  /** The caller's groups, by handle. */
  async groups(): Promise<Group[]> {
    return (await this.request("GET", "/api/groups", GroupsSchema)).groups;
  }

  /** Creates a group the caller owns. */
  async createGroup(handle: string, displayName: string): Promise<Group> {
    return this.request("POST", "/api/groups", GroupSchema, {
      handle,
      displayName,
    });
  }

  /** One group; its members only when the caller is one of them. */
  async group(handle: string): Promise<Group> {
    return this.request("GET", groupPath(handle), GroupSchema);
  }

  /** Changes a group's name, default role or handle. Owners only. */
  async updateGroup(
    handle: string,
    changes: { displayName?: string; defaultRole?: Role; handle?: string },
  ): Promise<Group> {
    return this.request("PATCH", groupPath(handle), GroupSchema, changes);
  }

  /** Adds `user` to the group or changes their role; answers the members. */
  async setGroupMember(
    handle: string,
    user: string,
    role: GroupRole,
  ): Promise<GroupMember[]> {
    return (
      await this.request(
        "PUT",
        `${groupPath(handle)}/members`,
        GroupMembersSchema,
        { handle: user, role },
      )
    ).members;
  }

  /** Takes `user` out of the group (owners), or leaves it (yourself). */
  async removeGroupMember(handle: string, user: string): Promise<void> {
    await this.send(
      "DELETE",
      `${groupPath(handle)}/members/${encodeURIComponent(user)}`,
    );
  }

  // ── Handles ───────────────────────────────────────────────────────────

  /** Users and groups whose handle or name starts with `query`. */
  async searchHandles(query: string): Promise<Handle[]> {
    const search = new URLSearchParams({ q: query });
    return (await this.request("GET", `/api/handles?${search}`, HandlesSchema))
      .handles;
  }

  /** What `handle` names, or null when nobody has it. */
  async handle(handle: string): Promise<Handle | null> {
    try {
      return await this.request(
        "GET",
        `/api/handles/${encodeURIComponent(handle)}`,
        HandleSchema,
      );
    } catch (error) {
      if (error instanceof AccountRequestError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }
}

/** The roles a project grants, least first, with what each may do. */
export const ROLES: { role: Role; label: string; description: string }[] = [
  { role: "viewer", label: "Viewer", description: "Reads, exports, comments" },
  { role: "editor", label: "Editor", description: "Also edits" },
  {
    role: "owner",
    label: "Owner",
    description: "Also shares, moves, renames and deletes",
  },
];

/** Who may see a project, most closed first. */
export const VISIBILITIES: {
  visibility: Visibility;
  label: string;
  description: string;
}[] = [
  {
    visibility: "private",
    label: "Private",
    description:
      "Namespace owners and members, people and groups it is shared with, and instance admins",
  },
  {
    visibility: "internal",
    label: "Internal",
    description: "Everyone signed in to this server, guests included",
  },
  {
    visibility: "public",
    label: "Public",
    description: "Anyone with the link",
  },
];

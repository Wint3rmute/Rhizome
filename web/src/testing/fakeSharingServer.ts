// A fake rhizome-server's sharing, group and handle routes (database mode),
// behind `fetch`, for the sharing client's tests and the sharing pages'
// stories.
//
// It follows the real server where the client depends on it: only a
// project's owners see and change its members, visibility and namespace;
// only a group's owners change it, and its last owner stays; a moved
// project's old address answers with the project at its new one (as a
// browser's `fetch` does after following the 308). Roles are seeded, not
// worked out from groups and visibility as the server does.
import type { Account } from "../account/account";
import type {
  Group,
  GroupMember,
  GroupRole,
  Handle,
  ProjectMember,
} from "../account/sharing";
import type { Project, Role, Visibility } from "../vfs/types";
import { FAKE_NOW } from "./fakeAccountServer";

/** One project the fake holds, with the caller's role on it. */
export interface FakeProject {
  project: Project;
  members: ProjectMember[];
}

/** One group the fake holds. */
export interface FakeGroup {
  handle: string;
  displayName: string;
  defaultRole: Role;
  members: { user: Account; role: GroupRole }[];
}

export interface FakeSharingServer {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** The caller's account. */
  me: Account;
  /** Every other account, for handle lookups. */
  users: Account[];
  projects: Map<string, FakeProject>;
  groups: Map<string, FakeGroup>;
  /** Old project ids to their new ones. */
  moved: Map<string, string>;
  /** Every request, as `METHOD path`. */
  calls: string[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function refuse(status: number, message: string): Response {
  return json({ message }, status);
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** A project the caller sees with `role`, from the parts a test cares about. */
export function fakeProject(id: string, parts: Partial<Project> = {}): Project {
  return {
    id,
    name: id.split("/")[1] ?? id,
    createdAt: FAKE_NOW,
    updatedAt: FAKE_NOW,
    role: "owner",
    visibility: "public",
    ...parts,
  };
}

export function makeFakeSharingServer(seed: {
  me: Account;
  users?: Account[];
  projects?: FakeProject[];
  groups?: FakeGroup[];
}): FakeSharingServer {
  const server: FakeSharingServer = {
    me: seed.me,
    users: [seed.me, ...(seed.users ?? [])],
    projects: new Map(
      (seed.projects ?? []).map((each) => [each.project.id, each]),
    ),
    groups: new Map((seed.groups ?? []).map((group) => [group.handle, group])),
    moved: new Map(),
    calls: [],
    fetch: (input, init) => {
      const url = new URL(urlOf(input), "http://rhizome.test");
      const method = (init?.method ?? "GET").toUpperCase();
      server.calls.push(`${method} ${url.pathname}`);
      const body: Record<string, unknown> =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : {};
      return Promise.resolve(answer(method, url, body));
    },
  };

  function handleOf(handle: string): Handle | null {
    const user = server.users.find((each) => each.handle === handle);
    if (user !== undefined) {
      return {
        kind: "user",
        handle,
        displayName: user.displayName,
        deactivated: user.deactivated,
      };
    }
    const group = server.groups.get(handle);
    if (group === undefined) return null;
    return {
      kind: "group",
      handle,
      displayName: group.displayName,
      deactivated: false,
    };
  }

  function groupJson(group: FakeGroup): Group {
    const mine = group.members.find(
      (member) => member.user.handle === server.me.handle,
    );
    return {
      handle: group.handle,
      displayName: group.displayName,
      defaultRole: group.defaultRole,
      createdAt: FAKE_NOW,
      yourRole: mine?.role ?? null,
      ...(mine !== undefined && { members: groupMembers(group) }),
    };
  }

  function groupMembers(group: FakeGroup): GroupMember[] {
    return [...group.members].sort(
      (a, b) =>
        Number(b.role === "owner") - Number(a.role === "owner") ||
        a.user.handle.localeCompare(b.user.handle),
    );
  }

  function ownsGroup(group: FakeGroup): boolean {
    return group.members.some(
      (member) =>
        member.user.handle === server.me.handle && member.role === "owner",
    );
  }

  function projectAnswer(
    method: string,
    id: string,
    rest: string,
    body: Record<string, unknown>,
  ): Response {
    const movedTo = server.moved.get(id);
    const held = server.projects.get(movedTo ?? id);
    if (held === undefined) return refuse(404, "unknown project");
    if (rest === "" && method === "GET") return json(held.project);
    if (held.project.role !== "owner") {
      return refuse(403, `only the owners of \`${id}\` can do this`);
    }
    if (rest === "" && method === "PATCH") {
      if (typeof body.visibility === "string") {
        held.project = {
          ...held.project,
          visibility: body.visibility as Visibility,
        };
      }
      if (typeof body.namespace === "string") {
        const slug = id.split("/")[1] ?? "";
        const next = `${body.namespace}/${slug}`;
        server.projects.delete(id);
        held.project = { ...held.project, id: next };
        server.projects.set(next, held);
        server.moved.set(id, next);
      }
      return json(held.project);
    }
    if (rest === "/members" && method === "GET") {
      return json({ members: held.members });
    }
    if (rest === "/members" && method === "PUT") {
      const handle = handleOf(String(body.handle));
      if (handle === null) {
        return refuse(
          404,
          `no user or group has the username \`${String(body.handle)}\``,
        );
      }
      const member: ProjectMember = {
        kind: handle.kind,
        handle: handle.handle,
        displayName: handle.displayName,
        role: body.role as Role,
        deactivated: handle.deactivated,
      };
      held.members = [
        ...held.members.filter((each) => each.handle !== handle.handle),
        member,
      ];
      return json({ members: held.members });
    }
    const removed = /^\/members\/([^/]+)$/.exec(rest);
    if (removed && method === "DELETE") {
      const handle = decodeURIComponent(removed[1] ?? "");
      held.members = held.members.filter((each) => each.handle !== handle);
      return new Response(null, { status: 204 });
    }
    return refuse(404, "not found");
  }

  function groupAnswer(
    method: string,
    handle: string,
    rest: string,
    body: Record<string, unknown>,
  ): Response {
    const group = server.groups.get(handle);
    if (group === undefined) {
      return refuse(404, `no group has the username \`${handle}\``);
    }
    if (rest === "" && method === "GET") return json(groupJson(group));
    const leaving =
      method === "DELETE" && rest === `/members/${server.me.handle}`;
    if (!leaving && !ownsGroup(group)) {
      return refuse(403, `only the owners of \`${handle}\` can do this`);
    }
    if (rest === "" && method === "PATCH") {
      if (typeof body.displayName === "string") {
        group.displayName = body.displayName;
      }
      if (typeof body.defaultRole === "string") {
        group.defaultRole = body.defaultRole as Role;
      }
      if (typeof body.handle === "string" && body.handle !== handle) {
        server.groups.delete(handle);
        group.handle = body.handle;
        server.groups.set(group.handle, group);
      }
      return json(groupJson(group));
    }
    const owners = group.members.filter((member) => member.role === "owner");
    if (rest === "/members" && method === "PUT") {
      const user = server.users.find((each) => each.handle === body.handle);
      if (user === undefined) {
        return refuse(
          404,
          `no account has the username \`${String(body.handle)}\``,
        );
      }
      const role = body.role as GroupRole;
      if (
        role !== "owner" &&
        owners.length === 1 &&
        owners[0]?.user.handle === user.handle
      ) {
        return refuse(409, "a group needs at least one owner");
      }
      group.members = [
        ...group.members.filter((member) => member.user.handle !== user.handle),
        { user, role },
      ];
      return json({ members: groupMembers(group) });
    }
    const removed = /^\/members\/([^/]+)$/.exec(rest);
    if (removed && method === "DELETE") {
      const user = decodeURIComponent(removed[1] ?? "");
      if (owners.length === 1 && owners[0]?.user.handle === user) {
        return refuse(409, "a group needs at least one owner");
      }
      group.members = group.members.filter(
        (member) => member.user.handle !== user,
      );
      return new Response(null, { status: 204 });
    }
    return refuse(404, "not found");
  }

  function answer(
    method: string,
    url: URL,
    body: Record<string, unknown>,
  ): Response {
    const path = url.pathname;
    if (path === "/api/projects" && method === "GET") {
      const namespace = url.searchParams.get("namespace");
      const projects = [...server.projects.values()]
        .map((each) => each.project)
        .filter(
          (project) =>
            namespace === null || project.id.startsWith(`${namespace}/`),
        );
      return json({ projects });
    }
    const project = /^\/api\/projects\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (project) {
      const id = `${decodeURIComponent(project[1] ?? "")}/${decodeURIComponent(project[2] ?? "")}`;
      return projectAnswer(method, id, project[3] ?? "", body);
    }
    if (path === "/api/groups" && method === "GET") {
      return json({
        groups: [...server.groups.values()]
          .filter((group) =>
            group.members.some(
              (member) => member.user.handle === server.me.handle,
            ),
          )
          .map(groupJson),
      });
    }
    if (path === "/api/groups" && method === "POST") {
      if (!server.me.isAdmin) {
        return refuse(403, "only admins can create groups");
      }
      const handle = String(body.handle);
      if (handleOf(handle) !== null) {
        return refuse(409, `the username \`${handle}\` is taken`);
      }
      const group: FakeGroup = {
        handle,
        displayName:
          typeof body.displayName === "string" && body.displayName !== ""
            ? body.displayName
            : handle,
        defaultRole: "editor",
        members: [{ user: server.me, role: "owner" }],
      };
      server.groups.set(handle, group);
      return json(groupJson(group), 201);
    }
    const group = /^\/api\/groups\/([^/]+)(\/.*)?$/.exec(path);
    if (group) {
      return groupAnswer(
        method,
        decodeURIComponent(group[1] ?? ""),
        group[2] ?? "",
        body,
      );
    }
    if (path === "/api/handles" && method === "GET") {
      const query = (url.searchParams.get("q") ?? "").toLowerCase();
      const handles = [
        ...server.users.map((user) => user.handle),
        ...server.groups.keys(),
      ]
        .filter((handle) => query !== "" && handle.startsWith(query))
        .sort()
        .map(handleOf);
      return json({ handles });
    }
    const named = /^\/api\/handles\/([^/]+)$/.exec(path);
    if (named && method === "GET") {
      const found = handleOf(decodeURIComponent(named[1] ?? ""));
      return found === null
        ? refuse(404, "no user or group has the username")
        : json(found);
    }
    return refuse(404, "not found");
  }

  return server;
}

/** A group of `members` (the first one its owner), from a test's parts. */
export function fakeGroup(
  handle: string,
  members: { user: Account; role: GroupRole }[],
  parts: Partial<FakeGroup> = {},
): FakeGroup {
  return {
    handle,
    displayName: handle,
    defaultRole: "editor",
    members,
    ...parts,
  };
}

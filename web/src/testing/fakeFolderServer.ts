// A fake rhizome-server in folder mode, behind `fetch`: the per-project API
// (`GET /api/projects`, `GET|PUT|PATCH .../files` with `?path=`, `PATCH`
// and `DELETE` on a project) over an in-memory data dir, recording every call.
//
// It follows the real server's rules where the store depends on them: only
// the `local` namespace exists; a project is listed and readable once it
// holds `main.hcl`; a write auto-acquires a free lock and is refused (409)
// while another tab holds it or when its base version is stale; a rename
// moves the whole project and refuses a taken address with
// `409 { exists }`. Holders are told apart by the `x-rhizome-tab` header
// (the fake has no cookies, so the tab stands in for session plus tab).
import { projectSlug } from "../vfs/slug";

export interface FakeCall {
  method: string;
  url: string;
  body: string | null;
  tab: string | null;
  name: string | null;
}

export interface FakeFolderProject {
  /** Path -> content; null for a directory. */
  files: Map<string, string | null>;
  /** When each file was last written, by its path. */
  written: Map<string, string>;
  version: number;
  /** What tells it from any other one at the same address. */
  id: number;
  /** The mark of the save that created it. */
  creation?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FakeFolderServer {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  calls: FakeCall[];
  /** The data dir, by slug. */
  projects: Map<string, FakeFolderProject>;
  /** Held locks, by slug. */
  locks: Map<string, { tab: string; name: string }>;
  /** Seeds a project directly, as an edit on disk would. */
  seed: (slug: string, files: Record<string, string | null>) => void;
  /** Answer every request with this status instead (null: behave). */
  failWith: number | null;
  /** Reject every request, as `fetch` does offline. */
  networkDown: boolean;
}

const MARKER = "main.hcl";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** With `identities`, versions name their project, as in database mode. */
export function makeFakeFolderServer(identities = false): FakeFolderServer {
  let made = 0;
  const calls: FakeCall[] = [];
  const projects = new Map<string, FakeFolderProject>();
  const locks = new Map<string, { tab: string; name: string }>();
  let clock = 0;
  const now = (): string =>
    new Date(Date.UTC(2024, 0, 1, 0, 0, clock++)).toISOString();

  const listed = (slug: string): FakeFolderProject | null => {
    const project = projects.get(slug);
    return project !== undefined &&
      typeof project.files.get(MARKER) === "string"
      ? project
      : null;
  };
  const entry = (slug: string, project: FakeFolderProject) => ({
    id: `local/${slug}`,
    namespace: "local",
    slug,
    name: slug,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  });
  const versionOf = (project: FakeFolderProject): string =>
    `v${String(project.version)}${identities ? `-${String(project.id)}` : ""}`;
  const lockFields = (slug: string, tab: string | null) => {
    const lock = locks.get(slug);
    return lock === undefined
      ? { lockedBy: null, lockedByYou: false }
      : { lockedBy: lock.name, lockedByYou: lock.tab === tab };
  };

  const server: FakeFolderServer = {
    calls,
    projects,
    locks,
    failWith: null,
    networkDown: false,
    seed: (slug, files) => {
      const at = now();
      projects.set(slug, {
        files: new Map(Object.entries(files)),
        written: new Map(Object.keys(files).map((path) => [path, at])),
        version: 1,
        id: made++,
        createdAt: at,
        updatedAt: at,
      });
    },
    fetch: (input, init) => {
      const url = urlOf(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const tab = headers.get("x-rhizome-tab");
      const rawName = headers.get("x-rhizome-name");
      const name =
        rawName === null ? `guest-${tab ?? "?"}` : decodeURIComponent(rawName);
      const body = typeof init?.body === "string" ? init.body : null;
      calls.push({
        method,
        url,
        body,
        tab,
        name: rawName === null ? null : name,
      });
      if (server.networkDown) {
        return Promise.reject(new TypeError("network down"));
      }
      if (server.failWith !== null) {
        return Promise.resolve(
          new Response("server error", { status: server.failWith }),
        );
      }
      return Promise.resolve(handle(method, url, body, tab, name));
    },
  };

  const heldElsewhere = (slug: string, tab: string | null): string | null => {
    const lock = locks.get(slug);
    return lock !== undefined && lock.tab !== tab ? lock.name : null;
  };

  // The versions each project's last saver made out of each other.
  const chains = new Map<string, { tab: string | null; versions: string[] }>();

  function handle(
    method: string,
    url: string,
    body: string | null,
    tab: string | null,
    name: string,
  ): Response {
    const parsedUrl = new URL(url, "http://fake");
    const path = parsedUrl.pathname;
    const asked = parsedUrl.searchParams.getAll("path");
    const only = asked.length === 0 ? null : asked;
    if (path === "/api/projects" && method === "GET") {
      const list = [...projects.keys()].sort().flatMap((slug) => {
        const project = listed(slug);
        return project === null
          ? []
          : [{ ...entry(slug, project), ...lockFields(slug, tab) }];
      });
      return json({ projects: list });
    }
    const match = /^\/api\/projects\/([^/]+)\/([^/]+)(?:\/([a-z]+))?$/.exec(
      path,
    );
    if (match === null) return new Response("not found", { status: 404 });
    const [, namespace, slug = "", action] = match;
    if (namespace !== "local") return json({ message: "unknown project" }, 404);
    const project = listed(slug);

    if (action === undefined && method === "GET") {
      if (project === null) return json({ message: "unknown project" }, 404);
      return json({
        ...entry(slug, project),
        version: versionOf(project),
        ...lockFields(slug, tab),
      });
    }
    if (action === undefined && method === "PATCH") {
      if (project === null) return json({ message: "unknown project" }, 404);
      const requested = (JSON.parse(body ?? "{}") as { name?: unknown }).name;
      if (typeof requested !== "string")
        return json({ message: "invalid" }, 400);
      let target: string;
      try {
        target = projectSlug(requested);
      } catch {
        return json({ message: "invalid name" }, 400);
      }
      const holder = heldElsewhere(slug, tab) ?? heldElsewhere(target, tab);
      if (holder !== null) {
        return json(
          { lockedBy: holder, lockedByYou: false, message: "locked" },
          409,
        );
      }
      if (target !== slug && projects.has(target)) {
        return json({ exists: `local/${target}`, message: "taken" }, 409);
      }
      projects.delete(slug);
      projects.set(target, project);
      locks.delete(slug);
      return json(entry(target, project));
    }
    if (action === undefined && method === "DELETE") {
      if (!projects.has(slug)) return json({ message: "unknown project" }, 404);
      const holder = heldElsewhere(slug, tab);
      if (holder !== null) {
        return json(
          { lockedBy: holder, lockedByYou: false, message: "locked" },
          409,
        );
      }
      projects.delete(slug);
      locks.delete(slug);
      return new Response(null, { status: 204 });
    }
    if (action === "files" && method === "GET") {
      if (project === null) return json({ message: "unknown project" }, 404);
      return json({
        project: entry(slug, project),
        version: versionOf(project),
        ...(only === null &&
          project.creation !== undefined && { creation: project.creation }),
        files: [...project.files]
          .filter(([path]) => only?.includes(path) ?? true)
          .map(([path, content]) =>
            content === null
              ? { path }
              : { path, content, updatedAt: project.written.get(path) },
          ),
        ...(only !== null && {
          missing: only.filter((path) => !project.files.has(path)),
        }),
      });
    }
    if (action === "files" && (method === "PUT" || method === "PATCH")) {
      const parsed = JSON.parse(body ?? "{}") as {
        base_revision?: string;
        in_flight?: boolean;
        creation?: string;
        files?: { path: string; content?: string }[];
        changes?: Record<string, string | null>;
      };
      // A patch only changes a project that is there.
      if (method === "PATCH" && project === null)
        return json({ message: "unknown project" }, 404);
      const holder = heldElsewhere(slug, tab);
      if (holder !== null) {
        return json(
          { lockedBy: holder, lockedByYou: false, message: "locked" },
          409,
        );
      }
      const existing = projects.get(slug);
      // A project that is not there (any more) is at version "0", so a save
      // based on what used to be at the address is stale too.
      const current = existing === undefined ? "0" : versionOf(existing);
      // A closing tab's own saves count as its base (see save_chain.rs).
      const chain = chains.get(slug);
      const follows =
        parsed.in_flight === true &&
        chain?.tab === tab &&
        chain.versions.at(-1) === current &&
        chain.versions.includes(parsed.base_revision ?? "");
      if (
        parsed.base_revision !== undefined &&
        parsed.base_revision !== current &&
        !follows
      ) {
        return json({ version: current, message: "stale" }, 409);
      }
      locks.set(slug, { tab: tab ?? "", name });
      const at = now();
      const written: FakeFolderProject = existing ?? {
        files: new Map(),
        written: new Map(),
        version: 0,
        id: made++,
        ...(parsed.creation !== undefined && { creation: parsed.creation }),
        createdAt: at,
        updatedAt: at,
      };
      const before = new Map(written.files);
      if (method === "PUT") {
        written.files = new Map(
          (parsed.files ?? []).map((file) => [file.path, file.content ?? null]),
        );
      } else {
        for (const [file, content] of Object.entries(parsed.changes ?? {})) {
          if (content === null) written.files.delete(file);
          else written.files.set(file, content);
        }
      }
      // As the server does: a file that stays as it was keeps its time.
      for (const [file, content] of written.files)
        if (before.get(file) !== content) written.written.set(file, at);
      written.version += 1;
      written.updatedAt = at;
      projects.set(slug, written);
      const version = versionOf(written);
      if (chain?.tab === tab && chain.versions.at(-1) === current)
        chain.versions.push(version);
      else chains.set(slug, { tab, versions: [current, version] });
      return json({ version: versionOf(written), ...lockFields(slug, tab) });
    }
    return new Response("not found", { status: 404 });
  }

  return server;
}

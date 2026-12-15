// A fake database-mode server for a project's history (history/history.ts):
// revisions a page at a time, the tree at a revision or baseline, restores
// and baselines, kept in memory like the server keeps them. For stories and
// tests.
import type { Baseline, Revision } from "../history/history";
import type { FetchLike } from "../vfs/vfsStore";

export interface FakeHistoryServerOptions {
  /** The revisions, newest first. */
  revisions?: Revision[];
  /** The baselines, newest revision first. */
  baselines?: Baseline[];
  /** Each revision's `main.hcl`, by number; "" when not given. */
  contents?: Record<number, string>;
  /** Revisions per page. */
  pageSize?: number;
}

/** One revision saved by Ada on the web, unless `overrides` say otherwise. */
export function fakeRevision(
  number: number,
  overrides: Partial<Revision> = {},
): Revision {
  const minute = String(number % 60).padStart(2, "0");
  return {
    number,
    createdAt: `2026-12-13T10:${minute}:00.000Z`,
    author: { handle: "ada", displayName: "Ada Lovelace" },
    authorName: "Ada Lovelace",
    via: "web",
    agent: false,
    client: null,
    hold: "hold-1",
    details: {},
    modelDiff: { comparable: true, changes: [] },
    ...overrides,
  };
}

/** A baseline of Ada's pinning `revision`. */
export function fakeBaseline(
  name: string,
  revision: number,
  overrides: Partial<Baseline> = {},
): Baseline {
  return {
    slug: name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-"),
    name,
    description: "",
    revision,
    author: { handle: "ada", displayName: "Ada Lovelace" },
    createdAt: "2026-12-13T11:00:00.000Z",
    ...overrides,
  };
}

/** The URL a `fetch` was asked for. */
function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/** A JSON answer. */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A fake server and what it was asked. */
export interface FakeHistoryServer {
  fetch: FetchLike;
  /** `METHOD path?query` of every request, in order. */
  requests: string[];
  revisions: Revision[];
  baselines: Baseline[];
}

/** A fake history server for one project (any address). */
export function fakeHistoryServer(
  opts: FakeHistoryServerOptions = {},
): FakeHistoryServer {
  const server: FakeHistoryServer = {
    fetch: () => Promise.reject(new Error("unset")),
    requests: [],
    revisions: [...(opts.revisions ?? [])],
    baselines: [...(opts.baselines ?? [])],
  };
  const contents = { ...opts.contents };
  const pageSize = opts.pageSize ?? 50;

  const files = (revision: number) => [
    { path: "main.hcl", content: contents[revision] ?? "" },
  ];

  server.fetch = (input, init) => {
    const url = new URL(urlOf(input), "http://fake");
    const method = init?.method ?? "GET";
    server.requests.push(`${method} ${url.pathname}${url.search}`);
    const parts = url.pathname.split("/").slice(5);
    const [resource, id, action] = parts;
    if (resource === "revisions" && id === undefined) {
      const before = Number(url.searchParams.get("before") ?? Infinity);
      const limit = Number(url.searchParams.get("limit") ?? pageSize);
      const page = server.revisions
        .filter((revision) => revision.number < before)
        .slice(0, limit);
      const last = page.at(-1)?.number ?? 1;
      const more = server.revisions.some((revision) => revision.number < last);
      return Promise.resolve(
        json({ revisions: page, next: more ? last : null }),
      );
    }
    if (resource === "revisions" && action === "restore") {
      const from = Number(id);
      const head = server.revisions[0]?.number ?? 0;
      const number = head + 1;
      contents[number] = contents[from] ?? "";
      server.revisions.unshift(
        fakeRevision(number, {
          details: {
            label: `Restore revision ${String(from)}`,
            restoredFrom: from,
          },
        }),
      );
      return Promise.resolve(json({ version: String(number) }));
    }
    if (resource === "files") {
      const slug = url.searchParams.get("baseline");
      const baseline =
        slug === null
          ? null
          : (server.baselines.find((b) => b.slug === slug) ?? null);
      if (slug !== null && baseline === null) {
        return Promise.resolve(json({ message: "no such baseline" }, 404));
      }
      const revision =
        baseline?.revision ??
        Number(url.searchParams.get("revision") ?? server.revisions[0]?.number);
      return Promise.resolve(
        json({ revision, baseline, files: files(revision) }),
      );
    }
    if (resource === "baselines" && method === "GET") {
      return Promise.resolve(json({ baselines: server.baselines }));
    }
    if (resource === "baselines" && method === "POST") {
      const body = JSON.parse(
        typeof init?.body === "string" ? init.body : "{}",
      ) as {
        name: string;
        description: string;
        revision?: number;
      };
      const baseline = fakeBaseline(
        body.name,
        body.revision ?? server.revisions[0]?.number ?? 1,
        { description: body.description },
      );
      if (server.baselines.some((b) => b.slug === baseline.slug)) {
        return Promise.resolve(json({ message: "taken" }, 409));
      }
      server.baselines.unshift(baseline);
      server.baselines.sort((a, b) => b.revision - a.revision);
      return Promise.resolve(json(baseline, 201));
    }
    if (resource === "baselines" && method === "DELETE") {
      server.baselines = server.baselines.filter((b) => b.slug !== id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(json({ message: "not found" }, 404));
  };
  return server;
}

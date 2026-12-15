// A fake database-mode server for embed links (embeds/embeds.ts): a
// project's links, what a token shows (`GET /api/embed` with a bearer
// token), revoking, and the instance settings, kept in memory like the
// server keeps them. For stories and tests.
import type { EmbedLink, EmbedView } from "../embeds/embeds";
import type { FetchLike } from "../vfs/vfsStore";

/** A link of Ada's to `view`, unless `overrides` say otherwise. */
export function fakeEmbedLink(
  id: number,
  view: string,
  overrides: Partial<EmbedLink> = {},
): EmbedLink {
  return {
    id,
    view,
    baseline: null,
    creator: { handle: "ada", displayName: "Ada Lovelace" },
    createdAt: "2026-12-13T11:00:00.000Z",
    expiresAt: null,
    lastUsedAt: null,
    ...overrides,
  };
}

/** What a link to `ada/drone`'s view `drone` shows. */
export function fakeEmbedView(overrides: Partial<EmbedView> = {}): EmbedView {
  return {
    project: {
      id: "ada/drone",
      namespace: "ada",
      slug: "drone",
      name: "Drone",
    },
    view: "drone",
    path: "views/drone.hcl",
    revision: 3,
    baseline: null,
    files: [
      { path: "main.hcl", content: 'system "q" {}\n' },
      { path: "views" },
      {
        path: "views/drone.hcl",
        content: 'view "drone" {\n  system = "q"\n}\n',
        updatedAt: "2026-12-13T11:00:00.000Z",
      },
    ],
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

/** A request's header, whatever shape its headers came in. */
function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

export interface FakeEmbedServerOptions {
  /** The project's links, newest first. */
  links?: EmbedLink[];
  /** What each token shows. */
  tokens?: Record<string, EmbedView>;
  /** Whether embed links are on. */
  embedLinks?: boolean;
}

/** A fake server and what it was asked. */
export interface FakeEmbedServer {
  fetch: FetchLike;
  /** `METHOD path` of every request, in order. */
  requests: string[];
  links: EmbedLink[];
  tokens: Record<string, EmbedView>;
  embedLinks: boolean;
}

/** A fake embed link server for one project (any address). */
export function fakeEmbedServer(
  opts: FakeEmbedServerOptions = {},
): FakeEmbedServer {
  const server: FakeEmbedServer = {
    fetch: () => Promise.reject(new Error("unset")),
    requests: [],
    links: [...(opts.links ?? [])],
    tokens: { ...opts.tokens },
    embedLinks: opts.embedLinks ?? true,
  };
  let next = Math.max(0, ...server.links.map((link) => link.id)) + 1;

  server.fetch = (input, init) => {
    const url = new URL(urlOf(input), "http://fake");
    const method = init?.method ?? "GET";
    server.requests.push(`${method} ${url.pathname}`);
    const body = (): Record<string, unknown> =>
      JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<
        string,
        unknown
      >;
    if (url.pathname === "/api/embed") {
      const auth = headerOf(init, "authorization") ?? "";
      const shown = server.embedLinks
        ? server.tokens[auth.replace(/^Bearer /, "")]
        : undefined;
      return Promise.resolve(
        shown === undefined
          ? json({ message: "this embed link does not work" }, 401)
          : json(shown),
      );
    }
    if (url.pathname === "/api/admin/settings") {
      if (method === "PATCH") {
        const change = body();
        if (typeof change.embedLinks === "boolean") {
          server.embedLinks = change.embedLinks;
        }
      }
      return Promise.resolve(
        json({ settings: { embedLinks: server.embedLinks } }),
      );
    }
    const [resource, id] = url.pathname.split("/").slice(5);
    if (resource !== "embed-links") {
      return Promise.resolve(json({ message: "not found" }, 404));
    }
    if (method === "GET") {
      return Promise.resolve(json({ links: server.links }));
    }
    if (method === "POST") {
      if (!server.embedLinks) {
        return Promise.resolve(json({ message: "turned off" }, 403));
      }
      const request = body();
      const link = fakeEmbedLink(next, String(request.view), {
        baseline:
          typeof request.baseline === "string" ? request.baseline : null,
        expiresAt:
          typeof request.expiresInDays === "number"
            ? "2027-01-12T11:00:00.000Z"
            : null,
      });
      const token = `rhz_share_${String(next).padStart(4, "0")}`;
      next += 1;
      server.links.unshift(link);
      server.tokens[token] = fakeEmbedView({ view: link.view });
      return Promise.resolve(json({ token, link }, 201));
    }
    if (method === "DELETE") {
      const before = server.links.length;
      server.links = server.links.filter((link) => link.id !== Number(id));
      return Promise.resolve(
        server.links.length === before
          ? json({ message: "no such link" }, 404)
          : new Response(null, { status: 204 }),
      );
    }
    return Promise.resolve(json({ message: "not found" }, 404));
  };
  return server;
}

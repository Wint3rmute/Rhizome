// A fake rhizome-server's account routes (database mode), behind `fetch`,
// for the account client's tests and the account pages' stories.
//
// It follows the real server's rules where the client depends on them:
// `PATCH /api/me` makes a guest account for a visitor without one; tokens
// belong to the signed-in account and their secret is answered only once;
// the admin routes answer 401 without an account and 403 for non-admins;
// the setup link works once, and only while nobody is an admin. The fake has
// no cookies: `me` is the one browser's account.
import type { AccessToken, Account } from "../account/account";

export interface FakeAccountServer {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** The browser's account, or null for a visitor. */
  me: Account | null;
  /** Every account, by handle. */
  users: Account[];
  /** Access tokens, by owner handle. */
  tokens: Map<string, AccessToken[]>;
  /** The setup link's token, while one is out. */
  setupToken: string | null;
  /** One-time sign-in links: token to handle. */
  links: Map<string, string>;
  /** Every request, as `METHOD path`. */
  calls: string[];
}

/** The time every fake stamp uses, so stories render the same each run. */
export const FAKE_NOW = "2026-12-01T09:30:00.000Z";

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

/** A complete account from the parts a test cares about. */
export function fakeAccount(
  handle: string,
  parts: Partial<Account> = {},
): Account {
  return {
    handle,
    displayName: handle,
    isAdmin: false,
    isGuest: false,
    deactivated: false,
    createdAt: FAKE_NOW,
    ...parts,
  };
}

export function makeFakeAccountServer(
  seed: {
    me?: Account | null;
    users?: Account[];
    tokens?: Record<string, AccessToken[]>;
    setupToken?: string | null;
  } = {},
): FakeAccountServer {
  let nextToken = 100;
  let nextGuest = 1;
  const server: FakeAccountServer = {
    me: seed.me ?? null,
    users: [...(seed.users ?? (seed.me ? [seed.me] : []))],
    tokens: new Map(Object.entries(seed.tokens ?? {})),
    setupToken: seed.setupToken ?? null,
    links: new Map(),
    calls: [],
    fetch: (input, init) => {
      const url = new URL(urlOf(input), "http://rhizome.test");
      const method = (init?.method ?? "GET").toUpperCase();
      server.calls.push(`${method} ${url.pathname}`);
      const body: Record<string, unknown> =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : {};
      return Promise.resolve(answer(method, url.pathname, body));
    },
  };

  const meBody = () => ({
    user: server.me,
    displayName: server.me?.displayName ?? null,
  });

  function ensureMe(): Account {
    if (server.me !== null) return server.me;
    const guest = fakeAccount(`guest-${String(nextGuest++).padStart(8, "0")}`, {
      isGuest: true,
    });
    server.users.push(guest);
    server.me = guest;
    return guest;
  }

  function replace(user: Account): void {
    server.users = server.users.map((each) =>
      each.handle === user.handle ? user : each,
    );
    if (server.me?.handle === user.handle) server.me = user;
  }

  function answer(
    method: string,
    path: string,
    body: Record<string, unknown>,
  ): Response {
    if (path === "/api/me" && method === "GET") return json(meBody());
    if (path === "/api/me" && method === "PATCH") {
      const me = ensureMe();
      if (typeof body.displayName === "string") {
        const name = body.displayName.trim();
        if (name === "") return refuse(400, "the name must not be blank");
        replace({ ...me, displayName: name });
      }
      return json(meBody());
    }
    if (path === "/api/me/tokens" && method === "GET") {
      return json({ tokens: server.tokens.get(server.me?.handle ?? "") ?? [] });
    }
    if (path === "/api/me/tokens" && method === "POST") {
      const me = ensureMe();
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (name === "") return refuse(400, "the name must not be blank");
      if (body.scope !== "read" && body.scope !== "write") {
        return refuse(400, "scope must be `read` or `write`");
      }
      const id = nextToken++;
      const token: AccessToken = {
        id,
        name,
        scope: body.scope,
        createdAt: FAKE_NOW,
        lastUsedAt: null,
        expiresAt:
          typeof body.expiresInDays === "number"
            ? "2027-03-01T09:30:00.000Z"
            : null,
      };
      server.tokens.set(me.handle, [
        token,
        ...(server.tokens.get(me.handle) ?? []),
      ]);
      return json(
        { token: `rhz_pat_fake${String(id)}`, accessToken: token },
        201,
      );
    }
    const revoke = /^\/api\/me\/tokens\/(\d+)$/.exec(path);
    if (revoke && method === "DELETE") {
      const handle = server.me?.handle ?? "";
      const owned = server.tokens.get(handle) ?? [];
      const kept = owned.filter((token) => String(token.id) !== revoke[1]);
      if (kept.length === owned.length)
        return refuse(404, "no such access token");
      server.tokens.set(handle, kept);
      return new Response(null, { status: 204 });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      server.me = null;
      return new Response(null, { status: 204 });
    }
    if (path === "/api/auth/link/peek" && method === "POST") {
      const handle =
        typeof body.token === "string"
          ? server.links.get(body.token)
          : undefined;
      const user = server.users.find((each) => each.handle === handle);
      if (user === undefined || user.deactivated) {
        return refuse(400, "the sign-in link is not valid");
      }
      return json({ user, displayName: user.displayName });
    }
    if (path === "/api/auth/link" && method === "POST") {
      const handle =
        typeof body.token === "string"
          ? server.links.get(body.token)
          : undefined;
      const user = server.users.find((each) => each.handle === handle);
      if (user === undefined || user.deactivated) {
        return refuse(400, "the sign-in link is not valid");
      }
      server.links.delete(String(body.token));
      server.me = user;
      return json(meBody());
    }
    if (path === "/api/setup" && method === "POST") {
      if (
        server.setupToken === null ||
        body.token !== server.setupToken ||
        server.users.some((user) => user.isAdmin)
      ) {
        return refuse(403, "the setup link is not valid");
      }
      const handle = typeof body.handle === "string" ? body.handle : "";
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(handle)) {
        return refuse(400, `\`${handle}\` is not a valid username`);
      }
      const admin = fakeAccount(handle, {
        displayName: String(body.displayName),
        isAdmin: true,
      });
      server.users.push(admin);
      server.me = admin;
      server.setupToken = null;
      return json(meBody(), 201);
    }
    if (path.startsWith("/api/admin/")) {
      if (server.me === null) return refuse(401, "this needs an account");
      if (!server.me.isAdmin) return refuse(403, "only admins can do this");
    }
    if (path === "/api/admin/users" && method === "GET") {
      return json({ users: server.users });
    }
    const admin = /^\/api\/admin\/users\/([^/]+)$/.exec(path);
    if (admin && method === "PATCH") {
      const handle = decodeURIComponent(admin[1] ?? "");
      const user = server.users.find((each) => each.handle === handle);
      if (user === undefined) return refuse(404, "no such account");
      const changed = { ...user, deactivated: body.active !== true };
      replace(changed);
      return json(changed);
    }
    return refuse(404, "not found");
  }

  return server;
}

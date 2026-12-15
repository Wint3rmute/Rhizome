// Accounts on a rhizome server in database mode (proposal 0007).
//
// Everyone who changes something has an account. A visitor without one gets
// a guest account with their first change (the server makes it, named after
// the display name the browser sends). The first admin claims the instance
// through a one-time setup link the server logs on first start; other
// accounts sign in with one-time links from `rhizome users`. Personal access
// tokens let MCP clients and scripts act for an account.
//
//   GET    /api/me                  the account, or `user: null`
//   PATCH  /api/me                  rename; `{}` makes a guest account
//   GET    /api/me/tokens           access tokens, newest first
//   POST   /api/me/tokens           create one (its secret is shown once)
//   DELETE /api/me/tokens/{id}      revoke one
//   POST   /api/auth/logout         sign out
//   POST   /api/auth/link           sign in with a one-time link
//   POST   /api/auth/link/peek      who a one-time link signs in, without using it
//   POST   /api/setup               the first admin, from the setup link
//   GET    /api/admin/users         every account (admins)
//   PATCH  /api/admin/users/{handle} deactivate or reactivate (admins)
//
// Deliberately DOM free, like ../vfs/trash: everything goes through an
// injectable `fetch`, so stories and tests run it against a fake server.
import { z } from "zod";
import { identityHeaders } from "../collab/identity";
import type { FetchLike } from "../vfs/vfsStore";

export const AccountSchema = z.object({
  handle: z.string(),
  displayName: z.string(),
  isAdmin: z.boolean(),
  isGuest: z.boolean(),
  deactivated: z.boolean(),
  createdAt: z.string(),
});

/** An account, as anyone may see it. */
export type Account = z.infer<typeof AccountSchema>;

const MeSchema = z.object({ user: AccountSchema.nullable() });

const ScopeSchema = z.enum(["read", "write"]);

/** What an access token may do: read, or also edit. */
export type TokenScope = z.infer<typeof ScopeSchema>;

const AccessTokenSchema = z.object({
  id: z.number(),
  name: z.string(),
  scope: ScopeSchema,
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
});

/** A personal access token, without its secret. */
export type AccessToken = z.infer<typeof AccessTokenSchema>;

const TokensSchema = z.object({ tokens: z.array(AccessTokenSchema) });

const CreatedTokenSchema = z.object({
  token: z.string(),
  accessToken: AccessTokenSchema,
});

/** A token just created: its secret, shown this once, and the token. */
export type CreatedToken = z.infer<typeof CreatedTokenSchema>;

const UsersSchema = z.object({ users: z.array(AccountSchema) });

/** A refused account request, carrying the server's reason. */
export class AccountRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AccountRequestError";
    this.status = status;
  }
}

/** Options for `AccountClient`; every one has a browser default. */
export interface AccountClientOptions {
  fetch?: FetchLike;
  /** The identity headers sent with every request (tab, name, CSRF). */
  headers?: () => Record<string, string>;
}

/** The message a failed response carries: its `message`, or its text. */
export async function reasonOf(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const parsed = z
      .object({ message: z.string() })
      .safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data.message;
  } catch {
    // Not JSON: the text itself is the reason.
  }
  return text.trim() === "" ? `HTTP ${String(response.status)}` : text.trim();
}

/** Talks to the account routes of the page's own server. */
export class AccountClient {
  private readonly fetchImpl: FetchLike;
  private readonly headers: () => Record<string, string>;

  constructor(opts: AccountClientOptions = {}) {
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

  /** The signed-in account, or null for a visitor without one. */
  async me(): Promise<Account | null> {
    return (await this.request("GET", "/api/me", MeSchema)).user;
  }

  /** The account, making a guest account first when there is none. */
  async ensure(): Promise<Account> {
    const { user } = await this.request("PATCH", "/api/me", MeSchema, {});
    if (user === null) throw new AccountRequestError("No account", 500);
    return user;
  }

  /** Renames the account (making a guest account when there is none). */
  async rename(displayName: string): Promise<Account> {
    const { user } = await this.request("PATCH", "/api/me", MeSchema, {
      displayName,
    });
    if (user === null) throw new AccountRequestError("No account", 500);
    return user;
  }

  /** Signs out: this browser's session ends. */
  async logout(): Promise<void> {
    await this.send("POST", "/api/auth/logout");
  }

  /** Who a one-time link signs in as, without using it up. */
  async peekSignInLink(token: string): Promise<Account> {
    const { user } = await this.request(
      "POST",
      "/api/auth/link/peek",
      MeSchema,
      {
        token,
      },
    );
    if (user === null) throw new AccountRequestError("No account", 500);
    return user;
  }

  /** Signs this browser in with a one-time link's token. */
  async useSignInLink(token: string): Promise<Account> {
    const { user } = await this.request("POST", "/api/auth/link", MeSchema, {
      token,
    });
    if (user === null) throw new AccountRequestError("No account", 500);
    return user;
  }

  /** Creates the first admin with the setup link's token, signed in here. */
  async setup(
    token: string,
    handle: string,
    displayName: string,
  ): Promise<Account> {
    const { user } = await this.request("POST", "/api/setup", MeSchema, {
      token,
      handle,
      displayName,
    });
    if (user === null) throw new AccountRequestError("No account", 500);
    return user;
  }

  /** The account's access tokens, newest first. */
  async tokens(): Promise<AccessToken[]> {
    return (await this.request("GET", "/api/me/tokens", TokensSchema)).tokens;
  }

  /** Creates an access token; never expires when `expiresInDays` is null. */
  async createToken(
    name: string,
    scope: TokenScope,
    expiresInDays: number | null,
  ): Promise<CreatedToken> {
    return this.request("POST", "/api/me/tokens", CreatedTokenSchema, {
      name,
      scope,
      ...(expiresInDays !== null && { expiresInDays }),
    });
  }

  /** Revokes access token `id`: it stops working at once. */
  async revokeToken(id: number): Promise<void> {
    await this.send("DELETE", `/api/me/tokens/${String(id)}`);
  }

  /** Every account on the instance (admins only). */
  async users(): Promise<Account[]> {
    return (await this.request("GET", "/api/admin/users", UsersSchema)).users;
  }

  /** Deactivates (`active` false) or reactivates an account (admins only). */
  async setActive(handle: string, active: boolean): Promise<Account> {
    return this.request(
      "PATCH",
      `/api/admin/users/${encodeURIComponent(handle)}`,
      AccountSchema,
      { active },
    );
  }
}

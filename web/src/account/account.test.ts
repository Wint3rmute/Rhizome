import { describe, expect, it } from "vitest";
import { AccountClient, AccountRequestError } from "./account";
import {
  fakeAccount,
  makeFakeAccountServer,
} from "../testing/fakeAccountServer";

/** A client of `server` that sends the CSRF header like the app does. */
function clientOf(server: ReturnType<typeof makeFakeAccountServer>) {
  return new AccountClient({
    fetch: server.fetch,
    headers: () => ({ "x-rhizome-csrf": "1" }),
  });
}

describe("AccountClient", () => {
  it("reads a visitor as nobody and makes a guest account on demand", async () => {
    const server = makeFakeAccountServer();
    const client = clientOf(server);
    expect(await client.me()).toBeNull();

    const guest = await client.ensure();
    expect(guest.isGuest).toBe(true);
    expect(guest.handle).toMatch(/^guest-/);
    expect(await client.me()).toEqual(guest);
    expect(server.calls).toEqual([
      "GET /api/me",
      "PATCH /api/me",
      "GET /api/me",
    ]);
  });

  it("renames the account and reports the server's reason for a refusal", async () => {
    const server = makeFakeAccountServer({ me: fakeAccount("ada") });
    const client = clientOf(server);
    expect((await client.rename("Ada L.")).displayName).toBe("Ada L.");
    const refused = client.rename(" ");
    await expect(refused).rejects.toBeInstanceOf(AccountRequestError);
    await expect(refused).rejects.toMatchObject({
      status: 400,
      message: "the name must not be blank",
    });
  });

  it("creates, lists and revokes access tokens", async () => {
    const server = makeFakeAccountServer({ me: fakeAccount("ada") });
    const client = clientOf(server);
    const created = await client.createToken("laptop", "write", 30);
    expect(created.token).toMatch(/^rhz_pat_/);
    expect(created.accessToken).toMatchObject({
      name: "laptop",
      scope: "write",
    });
    expect(created.accessToken.expiresAt).not.toBeNull();
    const forever = await client.createToken("ci", "read", null);
    expect(forever.accessToken.expiresAt).toBeNull();

    expect((await client.tokens()).map((token) => token.name)).toEqual([
      "ci",
      "laptop",
    ]);
    await client.revokeToken(created.accessToken.id);
    expect((await client.tokens()).map((token) => token.name)).toEqual(["ci"]);
    await expect(
      client.revokeToken(created.accessToken.id),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("claims the first admin with the setup link once", async () => {
    const server = makeFakeAccountServer({ setupToken: "s3cret" });
    const client = clientOf(server);
    await expect(client.setup("wrong", "ada", "Ada")).rejects.toMatchObject({
      status: 403,
    });
    const admin = await client.setup("s3cret", "ada", "Ada");
    expect(admin).toMatchObject({
      handle: "ada",
      isAdmin: true,
      isGuest: false,
    });
    await expect(client.setup("s3cret", "eve", "Eve")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("signs in with a one-time link and out again", async () => {
    const server = makeFakeAccountServer({ users: [fakeAccount("bob")] });
    server.links.set("link-1", "bob");
    const client = clientOf(server);
    expect((await client.peekSignInLink("link-1")).handle).toBe("bob");
    expect((await client.useSignInLink("link-1")).handle).toBe("bob");
    await expect(client.useSignInLink("link-1")).rejects.toMatchObject({
      status: 400,
    });
    await client.logout();
    expect(await client.me()).toBeNull();
  });

  it("lets admins deactivate and reactivate accounts", async () => {
    const ada = fakeAccount("ada", { isAdmin: true });
    const server = makeFakeAccountServer({
      me: ada,
      users: [ada, fakeAccount("bob")],
    });
    const client = clientOf(server);
    expect((await client.setActive("bob", false)).deactivated).toBe(true);
    expect(
      (await client.users()).find((user) => user.handle === "bob"),
    ).toMatchObject({ deactivated: true });
    expect((await client.setActive("bob", true)).deactivated).toBe(false);

    server.me = fakeAccount("bob");
    await expect(client.users()).rejects.toMatchObject({ status: 403 });
  });

  it("sends JSON bodies with the identity headers", async () => {
    const seen: RequestInit[] = [];
    const server = makeFakeAccountServer();
    const client = new AccountClient({
      fetch: (input, init) => {
        seen.push(init ?? {});
        return server.fetch(input, init);
      },
      headers: () => ({ "x-rhizome-csrf": "1", "x-rhizome-tab": "t" }),
    });
    await client.rename("Grace");
    expect(seen[0]?.method).toBe("PATCH");
    expect(seen[0]?.headers).toEqual({
      "content-type": "application/json",
      "x-rhizome-csrf": "1",
      "x-rhizome-tab": "t",
    });
    expect(seen[0]?.body).toBe(JSON.stringify({ displayName: "Grace" }));
  });
});

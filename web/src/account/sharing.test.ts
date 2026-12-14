import { describe, expect, it } from "vitest";
import { AccountRequestError } from "./account";
import { SharingClient } from "./sharing";
import { fakeAccount } from "../testing/fakeAccountServer";
import {
  fakeGroup,
  fakeProject,
  makeFakeSharingServer,
} from "../testing/fakeSharingServer";

const ada = fakeAccount("ada", { displayName: "Ada" });
const bob = fakeAccount("bob", { displayName: "Bob" });

/** A client of `server` that sends the CSRF header like the app does. */
function clientOf(server: ReturnType<typeof makeFakeSharingServer>) {
  return new SharingClient({
    fetch: server.fetch,
    headers: () => ({ "x-rhizome-csrf": "1" }),
  });
}

describe("SharingClient", () => {
  it("changes who may see a project and who has which role on it", async () => {
    const server = makeFakeSharingServer({
      me: ada,
      users: [bob],
      projects: [{ project: fakeProject("ada/drone"), members: [] }],
    });
    const client = clientOf(server);
    const project = await client.setVisibility("ada/drone", "private");
    expect(project.visibility).toBe("private");

    const members = await client.setMember("ada/drone", "bob", "editor");
    expect(members).toEqual([
      {
        kind: "user",
        handle: "bob",
        displayName: "Bob",
        role: "editor",
        deactivated: false,
      },
    ]);
    expect(await client.members("ada/drone")).toEqual(members);
    await client.removeMember("ada/drone", "bob");
    expect(await client.members("ada/drone")).toEqual([]);

    const refused = client.setMember("ada/drone", "nobody", "viewer");
    await expect(refused).rejects.toBeInstanceOf(AccountRequestError);
    await expect(refused).rejects.toMatchObject({ status: 404 });
  });

  it("moves a project and finds it again from its old address", async () => {
    const server = makeFakeSharingServer({
      me: ada,
      projects: [{ project: fakeProject("ada/drone"), members: [] }],
      groups: [fakeGroup("crew", [{ user: ada, role: "owner" }])],
    });
    const client = clientOf(server);
    expect(await client.movedTo("ada/drone")).toBeNull();
    const moved = await client.transfer("ada/drone", "crew");
    expect(moved.id).toBe("crew/drone");
    expect(await client.movedTo("ada/drone")).toBe("crew/drone");
    expect(await client.movedTo("ada/ghost")).toBeNull();
    expect((await client.projectsIn("crew")).map((each) => each.id)).toEqual([
      "crew/drone",
    ]);
    expect((await client.project("crew/drone")).id).toBe("crew/drone");
  });

  it("creates groups and manages their members", async () => {
    // Only admins create groups.
    const refused = clientOf(makeFakeSharingServer({ me: ada, users: [bob] }));
    await expect(refused.createGroup("crew", "The Crew")).rejects.toMatchObject(
      { status: 403 },
    );
    const admin = { ...ada, isAdmin: true };
    const server = makeFakeSharingServer({ me: admin, users: [bob] });
    const client = clientOf(server);
    const crew = await client.createGroup("crew", "The Crew");
    expect(crew).toMatchObject({ yourRole: "owner", defaultRole: "editor" });
    await expect(client.createGroup("bob", "Bob's")).rejects.toMatchObject({
      status: 409,
    });

    const members = await client.setGroupMember("crew", "bob", "member");
    expect(members.map((member) => member.user.handle)).toEqual(["ada", "bob"]);
    const changed = await client.updateGroup("crew", { defaultRole: "viewer" });
    expect(changed.defaultRole).toBe("viewer");
    expect((await client.group("crew")).members).toHaveLength(2);
    expect((await client.groups()).map((group) => group.handle)).toEqual([
      "crew",
    ]);
    // The last owner stays.
    await expect(client.removeGroupMember("crew", "ada")).rejects.toMatchObject(
      { status: 409 },
    );
    await client.removeGroupMember("crew", "bob");
    expect((await client.group("crew")).members).toHaveLength(1);
  });

  it("looks up handles for member pickers and namespace pages", async () => {
    const server = makeFakeSharingServer({
      me: ada,
      users: [bob],
      groups: [fakeGroup("builders", [{ user: ada, role: "owner" }])],
    });
    const client = clientOf(server);
    expect(
      (await client.searchHandles("b")).map((handle) => handle.handle),
    ).toEqual(["bob", "builders"]);
    expect(await client.handle("builders")).toMatchObject({ kind: "group" });
    expect(await client.handle("nobody")).toBeNull();
  });
});

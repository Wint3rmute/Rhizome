import { describe, expect, it } from "vitest";
import { creationNamespaces } from "./creationNamespaces";
import type { Account } from "./account";
import type { Group } from "./sharing";

const ada: Account = {
  handle: "ada",
  displayName: "Ada Lovelace",
  isAdmin: false,
  isGuest: false,
  deactivated: false,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const group = (
  handle: string,
  displayName: string,
  yourRole: Group["yourRole"],
): Group => ({
  handle,
  displayName,
  defaultRole: "editor",
  createdAt: "2026-01-01T00:00:00.000Z",
  yourRole,
});

describe("creationNamespaces", () => {
  it("offers the account's namespace, then the groups it owns", () => {
    expect(
      creationNamespaces(ada, [
        group("drone-team", "Drone team", "owner"),
        group("crew", "Crew", "member"),
        group("builders", "Builders", "owner"),
      ]),
    ).toEqual([
      { handle: "ada", label: "@ada (your namespace)" },
      { handle: "drone-team", label: "@drone-team (Drone team)" },
      { handle: "builders", label: "@builders (Builders)" },
    ]);
  });

  it("keeps the account's own namespace when it owns no groups", () => {
    expect(creationNamespaces(ada, [group("crew", "Crew", "member")])).toEqual([
      { handle: "ada", label: "@ada (your namespace)" },
    ]);
  });
});

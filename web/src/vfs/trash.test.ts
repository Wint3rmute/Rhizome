// The trash client against a stubbed server: what it sends and what it reads.
import { describe, expect, it } from "vitest";
import { TrashClient } from "./trash";

/** A fetch that records every call and answers with `respond`. */
function stub(respond: (url: string, method: string) => Response) {
  const calls: string[] = [];
  const fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(`${method} ${url}`);
    return Promise.resolve(respond(url, method));
  };
  return { calls, fetch };
}

const headers = () => ({ "x-rhizome-tab": "tab-a" });

describe("TrashClient", () => {
  it("lists the trash, leaving out entries it cannot read", async () => {
    const server = stub(
      () =>
        new Response(
          JSON.stringify({
            projects: [
              {
                id: "local/drone",
                namespace: "local",
                slug: "drone",
                name: "drone",
                createdAt: "2026-12-01T00:00:00.000Z",
                updatedAt: "2026-12-02T00:00:00.000Z",
                deletedAt: "2026-12-03T00:00:00.000Z",
              },
              { id: "local/broken" },
            ],
          }),
        ),
    );
    const trash = new TrashClient({ fetch: server.fetch, headers });
    const listed = await trash.list();
    expect(listed.map((p) => [p.id, p.deletedAt])).toEqual([
      ["local/drone", "2026-12-03T00:00:00.000Z"],
    ]);
    expect(server.calls).toEqual(["GET /api/trash"]);
  });

  it("restores and deletes for good by address", async () => {
    const server = stub(() => new Response(null, { status: 204 }));
    const trash = new TrashClient({ fetch: server.fetch, headers });
    await trash.restore("local/drone");
    await trash.deleteForGood("local/drone");
    expect(server.calls).toEqual([
      "POST /api/trash/local/drone/restore",
      "DELETE /api/trash/local/drone",
    ]);
  });

  it("reports a refused request", async () => {
    const server = stub(() => new Response("unknown project", { status: 404 }));
    const trash = new TrashClient({ fetch: server.fetch, headers });
    await expect(trash.restore("local/drone")).rejects.toThrow(/404/);
    await expect(trash.list()).rejects.toThrow(/404/);
  });
});

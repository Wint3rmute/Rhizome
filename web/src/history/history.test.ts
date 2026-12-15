import { describe, expect, it } from "vitest";
import {
  compareQuery,
  comparePinFromSearch,
  groupRevisions,
  latestHref,
  HistoryClient,
  pinFromSearch,
  pinQuery,
  pinSearch,
  revisionFiles,
  revisionLabel,
  samePin,
} from "./history";
import {
  fakeBaseline,
  fakeHistoryServer,
  fakeRevision,
} from "../testing/fakeHistoryServer";

describe("pins", () => {
  it("read a revision or a baseline from the query", () => {
    expect(pinFromSearch(new URLSearchParams("revision=12"))).toEqual({
      kind: "revision",
      revision: 12,
    });
    expect(pinFromSearch(new URLSearchParams("baseline=pdr"))).toEqual({
      kind: "baseline",
      slug: "pdr",
    });
    for (const search of ["", "revision=0", "revision=x", "revision=1.5"]) {
      expect(pinFromSearch(new URLSearchParams(search))).toBeNull();
    }
  });

  it("write themselves back into a query", () => {
    expect(pinSearch({ kind: "revision", revision: 3 })).toBe("?revision=3");
    expect(pinQuery({ kind: "baseline", slug: "a b" })).toBe("baseline=a%20b");
    expect(pinSearch(null)).toBe("");
    expect(
      samePin(
        { kind: "revision", revision: 3 },
        { kind: "revision", revision: 3 },
      ),
    ).toBe(true);
    expect(samePin({ kind: "revision", revision: 3 }, null)).toBe(false);
  });
});

describe("links", () => {
  it("drop the pin to go back to the latest", () => {
    const url = new URL("http://x/p/a/b/code?revision=3&file=main.hcl#top");
    expect(latestHref(url)).toBe("/p/a/b/code?file=main.hcl#top");
    expect(latestHref(new URL("http://x/p?baseline=pdr"))).toBe("/p");
  });

  it("name what Code compares against", () => {
    const search = new URLSearchParams("revision=4&compareBaseline=pdr");
    expect(comparePinFromSearch(search)).toEqual({
      kind: "baseline",
      slug: "pdr",
    });
    expect(comparePinFromSearch(new URLSearchParams("revision=4"))).toBeNull();
    expect(compareQuery({ kind: "revision", revision: 2 })).toBe(
      "compareRevision=2",
    );
    expect(compareQuery(null)).toBe("");
  });
});

describe("revisions in words", () => {
  it("say what a save did", () => {
    expect(
      revisionLabel(fakeRevision(4, { details: { label: "Add pump" } })),
    ).toBe("Add pump");
    expect(
      revisionLabel(
        fakeRevision(4, { details: { tool: "connect_components" } }),
      ),
    ).toBe("connect components");
    expect(
      revisionLabel(
        fakeRevision(9, { details: { restoredFrom: 2, label: "x" } }),
      ),
    ).toBe("Restored revision 2");
    expect(revisionLabel(fakeRevision(1))).toBe("Created the project");
    expect(revisionLabel(fakeRevision(5))).toBe("Saved");
  });

  it("list the files a save touched", () => {
    const revision = fakeRevision(2, {
      details: { files: { changed: ["main.hcl"], removed: ["old.hcl"] } },
    });
    expect(revisionFiles(revision)).toEqual({
      added: [],
      changed: ["main.hcl"],
      removed: ["old.hcl"],
    });
    expect(revisionFiles(fakeRevision(3, { details: { files: 7 } }))).toEqual({
      added: [],
      changed: [],
      removed: [],
    });
  });

  it("group consecutive saves under one hold", () => {
    const groups = groupRevisions([
      fakeRevision(5, { hold: "b" }),
      fakeRevision(4, { hold: "b" }),
      fakeRevision(3, { hold: "a" }),
      fakeRevision(2, { hold: null }),
      fakeRevision(1, { hold: null }),
    ]);
    expect(groups.map((group) => group.revisions.map((r) => r.number))).toEqual(
      [[5, 4], [3], [2], [1]],
    );
    expect(groups[0]?.key).toBe(5);
  });
});

describe("HistoryClient", () => {
  const revisions = [3, 2, 1].map((n) => fakeRevision(n));

  it("reads revisions page by page", async () => {
    const server = fakeHistoryServer({ revisions, pageSize: 2 });
    const client = new HistoryClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const first = await client.revisions("ada/drone");
    expect(first.revisions.map((r) => r.number)).toEqual([3, 2]);
    expect(first.next).toBe(2);
    const older = await client.revisions("ada/drone", { before: first.next });
    expect(older.revisions.map((r) => r.number)).toEqual([1]);
    expect(older.next).toBeNull();
    expect(server.requests[1]).toBe(
      "GET /api/projects/ada/drone/revisions?before=2",
    );
  });

  it("reads what each revision changed in model terms", async () => {
    const modelDiff = {
      comparable: true,
      changes: [
        { entity: "system" as const, path: "q", change: "added" as const },
      ],
    };
    const server = fakeHistoryServer({
      revisions: [fakeRevision(2, { modelDiff }), fakeRevision(1)],
    });
    const client = new HistoryClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const page = await client.revisions("ada/drone");
    expect(page.revisions[0]?.modelDiff).toEqual(modelDiff);
    expect(page.revisions[1]?.modelDiff.changes).toEqual([]);
  });

  it("reads the tree at a past state and restores a revision", async () => {
    const server = fakeHistoryServer({
      revisions,
      contents: { 1: "one", 3: "three" },
      baselines: [fakeBaseline("PDR", 1)],
    });
    const client = new HistoryClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const past = await client.filesAt("ada/drone", {
      kind: "baseline",
      slug: "pdr",
    });
    expect(past.revision).toBe(1);
    expect(past.baseline?.name).toBe("PDR");
    expect(past.files[0]?.content).toBe("one");
    expect(await client.restore("ada/drone", 1)).toBe("4");
    expect(server.requests.at(-1)).toBe(
      "POST /api/projects/ada/drone/revisions/1/restore",
    );
  });

  it("creates, lists and deletes baselines", async () => {
    const server = fakeHistoryServer({ revisions });
    const client = new HistoryClient({
      fetch: server.fetch,
      headers: () => ({}),
    });
    const created = await client.createBaseline("ada/drone", {
      name: "CDR",
      revision: 2,
    });
    expect(created).toMatchObject({ slug: "cdr", revision: 2 });
    expect(await client.baselines("ada/drone")).toEqual([created]);
    await expect(
      client.createBaseline("ada/drone", { name: "cdr" }),
    ).rejects.toThrow("taken");
    await client.deleteBaseline("ada/drone", "cdr");
    expect(await client.baselines("ada/drone")).toEqual([]);
  });
});

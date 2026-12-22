import { describe, expect, it } from "vitest";
import { mergeFiles, type FileEntry } from "./reconcile";

/** File entries from path -> content; null for a directory. */
function files(tree: Record<string, string | null>): FileEntry[] {
  return Object.entries(tree).map(([path, content]) =>
    content === null ? { path } : { path, content },
  );
}

const base = files({ "main.hcl": "a", "b.md": "b", docs: null });

describe("mergeFiles", () => {
  it("keeps local edits when the server did not change", () => {
    const local = files({ "main.hcl": "mine", docs: null });
    expect(mergeFiles(base, local, base, [])).toEqual({
      files: local,
      remote: [],
      conflicts: [],
    });
  });

  it("knows a state an unanswered save left as its own", () => {
    const sent = files({ "main.hcl": "sent", "b.md": "b", docs: null });
    // Undone since: back to the base here, while the server has the edit.
    expect(mergeFiles(base, base, sent, [sent])).toEqual({
      files: base,
      remote: [],
      conflicts: [],
    });
  });

  it("combines edits, additions and deletions of different files", () => {
    const local = files({
      "main.hcl": "mine",
      "b.md": "b",
      docs: null,
      "docs/new.md": "n",
    });
    const remote = files({ "main.hcl": "a", docs: null, "c.md": "theirs" });
    const merged = mergeFiles(base, local, remote, []);
    expect(new Map(merged.files.map((f) => [f.path, f.content]))).toEqual(
      new Map([
        ["main.hcl", "mine"],
        ["docs", undefined],
        ["docs/new.md", "n"],
        ["c.md", "theirs"],
      ]),
    );
    expect(merged.remote.sort()).toEqual(["b.md", "c.md"]);
    expect(merged.conflicts).toEqual([]);
  });

  it("keeps the server's side of a file both changed", () => {
    const local = files({ "main.hcl": "mine", "b.md": "b", docs: null });
    const remote = files({ "main.hcl": "theirs", "b.md": "b", docs: null });
    expect(mergeFiles(base, local, remote, [])).toEqual({
      files: remote,
      remote: ["main.hcl"],
      conflicts: ["main.hcl"],
    });
  });

  it("keeps or gives up as a whole what one change wrote together", () => {
    const old = files({ a: "1", b: "1", c: "1", d: "1", e: "1" });
    const local = files({ a: "2", b: "2", c: "2", d: "2", e: "2" });
    const remote = files({ a: "1", b: "theirs", c: "1", d: "1", e: "1" });
    // `c` belongs to both changes, so the second one goes as well.
    const together = [["a", "b", "c"], ["c", "d"], ["e"]];
    const merged = mergeFiles(old, local, remote, [], together);
    expect(merged.files).toEqual(
      files({ a: "1", b: "theirs", c: "1", d: "1", e: "2" }),
    );
    expect(merged.conflicts).toEqual(["a", "b", "c", "d"]);
    expect(mergeFiles(old, local, old, [], together).files).toEqual(local);
  });

  it("takes the server's tree when the two cannot be one", () => {
    const local = files({
      "main.hcl": "a",
      "b.md": "b",
      docs: null,
      "docs/new.md": "n",
    });
    const remote = files({ "main.hcl": "a", "b.md": "b", docs: "a file" });
    const merged = mergeFiles(base, local, remote, []);
    expect(merged.files).toEqual(remote);
    expect(merged.conflicts).toEqual(["docs/new.md"]);
  });
});

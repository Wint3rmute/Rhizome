import { afterEach, describe, expect, it } from "vitest";
import {
  noteModelChange,
  noteMovedFile,
  takeSaveHints,
  withSaveLabel,
} from "./saveHints";

afterEach(() => {
  takeSaveHints();
});

describe("save hints", () => {
  it("are empty until something notes what it did", () => {
    expect(takeSaveHints()).toBeUndefined();
  });

  it("hand the actions, renames and moves to one save", () => {
    noteModelChange(
      [{ op: "add_system", label: "q", full_name: "" }],
      [{ kind: "system", from: "q", to: "quad" }],
    );
    noteMovedFile("views/a.hcl", "views/b.hcl");
    expect(takeSaveHints()).toEqual({
      actions: [{ op: "add_system", label: "q", full_name: "" }],
      renames: [{ kind: "system", from: "q", to: "quad" }],
      moved: { "views/a.hcl": "views/b.hcl" },
    });
    expect(takeSaveHints()).toBeUndefined();
  });

  it("label every save a transaction makes", async () => {
    const seen = await withSaveLabel("Rename component", () => {
      noteModelChange([{ op: "add_system", label: "q", full_name: "" }]);
      const first = takeSaveHints();
      const second = takeSaveHints();
      return [first, second];
    });
    expect(seen[0]?.label).toBe("Rename component");
    expect(seen[0]?.actions).toHaveLength(1);
    expect(seen[1]).toEqual({ label: "Rename component" });
    expect(takeSaveHints()).toBeUndefined();
  });

  it("keep the innermost label and drop it after a failure", async () => {
    await expect(
      withSaveLabel("Outer", () =>
        withSaveLabel("Inner", () => {
          expect(takeSaveHints()?.label).toBe("Inner");
          throw new Error("refused");
        }),
      ),
    ).rejects.toThrow("refused");
    expect(takeSaveHints()).toBeUndefined();
  });
});

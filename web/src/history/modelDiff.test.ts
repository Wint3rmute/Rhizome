import { describe, expect, it } from "vitest";
import {
  type ModelChange,
  type ModelDiff,
  changeCount,
  countChanges,
  describeChange,
  describeCounts,
  summarizeDiff,
  totalChanges,
} from "./modelDiff";

const added: ModelChange = {
  entity: "component",
  path: "drone/esc",
  change: "added",
};
const removed: ModelChange = {
  entity: "port",
  path: "esc/pwm",
  change: "removed",
};
const changed: ModelChange = {
  entity: "component",
  path: "imu",
  change: "changed",
  fields: ["full_name", "tags"],
};
const renamed: ModelChange = {
  entity: "system",
  path: "quad",
  change: "renamed",
  from: "drone",
};

describe("model changes in words", () => {
  it("says what happened to each entity", () => {
    expect(describeChange(added)).toBe("added component drone/esc");
    expect(describeChange(removed)).toBe("removed port esc/pwm");
    expect(describeChange(changed)).toBe(
      "changed component imu: full name, tags",
    );
    expect(describeChange(renamed)).toBe("renamed system drone to quad");
    expect(describeChange({ ...renamed, fields: ["icon"] })).toBe(
      "renamed system drone to quad (also icon)",
    );
  });

  it("counts changes by kind and sums them", () => {
    const diff: ModelDiff = {
      comparable: true,
      changes: [added, added, removed, changed, renamed],
    };
    const counts = countChanges(diff);
    expect(counts).toEqual({ added: 2, removed: 1, changed: 1, renamed: 1 });
    expect(totalChanges(counts)).toBe(5);
    expect(describeCounts(counts)).toBe(
      "2 added, 1 removed, 1 changed, 1 renamed",
    );
    expect(
      describeCounts({ added: 0, removed: 0, changed: 3, renamed: 0 }),
    ).toBe("3 changed");
    expect(changeCount(1)).toBe("1 change");
    expect(changeCount(14)).toBe("14 changes");
  });

  it("summarises a revision's diff, or why it cannot", () => {
    expect(summarizeDiff({ comparable: true, changes: [added, renamed] })).toBe(
      "1 added, 1 renamed",
    );
    expect(summarizeDiff({ comparable: true, changes: [] })).toBe(
      "No model changes",
    );
    expect(summarizeDiff({ comparable: false, changes: [] })).toBe(
      "Model could not be compared",
    );
  });
});

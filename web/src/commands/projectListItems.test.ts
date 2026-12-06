import { describe, expect, it, vi } from "vitest";
import type { Project } from "../vfs/types";
import { projectListItems, PROJECTS_GROUP } from "./projectListItems";

const project = (id: string, name: string): Project => ({
  id,
  name,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
});

const noop = () => {};
const rows = (projects: Project[] = []) =>
  projectListItems(projects, {
    onOpen: noop,
    onCreateEmpty: noop,
    onCreateFromExample: noop,
  });

describe("projectListItems", () => {
  it("offers one open row per project, then the two creation rows", () => {
    expect(
      rows([project("a", "Alpha"), project("b", "Beta")]).map((i) => i.label),
    ).toEqual([
      "Open Project: Alpha",
      "Open Project: Beta",
      "Create new empty project",
      "Create project from example",
    ]);
  });

  it("offers only the creation rows when there are no projects", () => {
    expect(rows().map((i) => i.id)).toEqual([
      "command:project:new",
      "command:project:example",
    ]);
  });

  it("gives every row a distinct id and a group", () => {
    const items = rows([project("a", "Alpha")]);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(items.every((i) => i.group === PROJECTS_GROUP)).toBe(true);
  });

  it("runs the matching callback", () => {
    const onOpen = vi.fn();
    const onCreateEmpty = vi.fn();
    const onCreateFromExample = vi.fn();
    const alpha = project("a", "Alpha");
    const items = projectListItems([alpha], {
      onOpen,
      onCreateEmpty,
      onCreateFromExample,
    });
    items.forEach((i) => i.action?.());
    expect(onOpen).toHaveBeenCalledWith(alpha);
    expect(onCreateEmpty).toHaveBeenCalledOnce();
    expect(onCreateFromExample).toHaveBeenCalledOnce();
  });
});

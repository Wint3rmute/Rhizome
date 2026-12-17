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
    onImportProject: noop,
    onCycleTheme: noop,
  });

describe("projectListItems", () => {
  it("distinguishes same-named projects by namespace", () => {
    expect(
      rows([
        {
          ...project("anne/drone", "Drone"),
          namespaceDisplayName: "Anne Lovelace",
        },
        {
          ...project("flyers/drone", "Drone"),
          namespaceDisplayName: "Flight Team",
        },
        project("local/drone", "Drone"),
      ]).map((i) => i.label),
    ).toEqual([
      "Open Project: Anne Lovelace / Drone",
      "Open Project: Flight Team / Drone",
      "Open Project: local / Drone",
      "Create new empty project",
      "Create project from example",
      "Import project from zip",
      "Cycle theme",
    ]);
  });

  it("offers only the creation rows when there are no projects", () => {
    expect(rows().map((i) => i.id)).toEqual([
      "command:project:new",
      "command:project:example",
      "command:project:import",
      "command:cycle-theme",
    ]);
  });

  it("gives every row a distinct id and a group", () => {
    const items = rows([project("a", "Alpha")]);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(
      items
        .filter((i) => i.id !== "command:cycle-theme")
        .every((i) => i.group === PROJECTS_GROUP),
    ).toBe(true);
  });

  it("runs the matching callback", () => {
    const onOpen = vi.fn();
    const onCreateEmpty = vi.fn();
    const onCreateFromExample = vi.fn();
    const onImportProject = vi.fn();
    const onCycleTheme = vi.fn();
    const alpha = project("a", "Alpha");
    const items = projectListItems([alpha], {
      onOpen,
      onCreateEmpty,
      onCreateFromExample,
      onImportProject,
      onCycleTheme,
    });
    items.forEach((i) => i.action?.());
    expect(onOpen).toHaveBeenCalledWith(alpha);
    expect(onCreateEmpty).toHaveBeenCalledOnce();
    expect(onCreateFromExample).toHaveBeenCalledOnce();
    expect(onImportProject).toHaveBeenCalledOnce();
    expect(onCycleTheme).toHaveBeenCalledOnce();
  });
});

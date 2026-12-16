import { describe, expect, it } from "vitest";
import {
  createPaletteIndex,
  paletteRows,
} from "../components/palette/commandPalette";
import { actionItems, ACTIONS_GROUP } from "./actionItems";

// Row actions reach into navigation (settings) and ThemeState (theme),
// which the unit under test must not touch — the callbacks stand in, so
// what is asserted is what gets offered and what each row says, not what
// opening settings or cycling the theme does.
const rows = () =>
  actionItems({
    onOpenSettings: () => {},
    onShowShortcuts: () => {},
    onCycleTheme: () => {},
    onToggleDiagnostics: () => {},
  });

describe("actionItems", () => {
  it("offers open-settings, show-shortcuts, cycle-theme and toggle-diagnostics", () => {
    expect(rows().map((i) => i.id)).toEqual([
      "command:open-settings",
      "command:show-shortcuts",
      "command:cycle-theme",
      "command:toggle-diagnostics",
    ]);
    expect(rows().map((i) => i.label)).toEqual([
      "Open Application Settings",
      "Keyboard shortcuts",
      "Cycle theme",
      "Toggle diagnostics",
    ]);
  });

  it("puts them all in one new group", () => {
    expect(new Set(rows().map((i) => i.group))).toEqual(
      new Set([ACTIONS_GROUP]),
    );
    expect(ACTIONS_GROUP).toBe("Actions");
  });

  it("gives every row a distinct id, since the list is keyed on it", () => {
    const ids = rows().map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has every row able to act, so no choice is a dead end", () => {
    for (const item of rows()) {
      expect(item.action).toBeTypeOf("function");
    }
  });

  it("calls back with the right action", () => {
    let opened = 0;
    let toggled = 0;
    for (const item of actionItems({
      onOpenSettings: () => (opened += 1),
      onShowShortcuts: () => {},
      onCycleTheme: () => (toggled += 1),
      onToggleDiagnostics: () => {},
    })) {
      item.action?.();
    }
    expect(opened).toBe(1);
    expect(toggled).toBe(1);
  });

  it("invokes only its own callback", () => {
    let opened = 0;
    let toggled = 0;
    const items = actionItems({
      onOpenSettings: () => (opened += 1),
      onShowShortcuts: () => {},
      onCycleTheme: () => (toggled += 1),
      onToggleDiagnostics: () => {},
    });
    items.find((i) => i.id === "command:open-settings")?.action?.();
    expect(opened).toBe(1);
    expect(toggled).toBe(0);
  });

  it("makes settings searchable by its synonym", () => {
    const found = paletteRows(createPaletteIndex(rows()), "preferences").map(
      (r) => r.item.id,
    );
    expect(found).toContain("command:open-settings");
  });

  it("makes theme searchable by mode and synonym", () => {
    for (const query of ["theme", "dark", "light", "netrunner", "appearance"]) {
      const found = paletteRows(createPaletteIndex(rows()), query).map(
        (r) => r.item.id,
      );
      expect(found, `${query} must find cycle-theme`).toContain(
        "command:cycle-theme",
      );
    }
  });

  it("offers toggle-cinematic only when asked (modeling page)", () => {
    expect(rows().map((i) => i.id)).not.toContain("command:toggle-cinematic");
    const items = actionItems({
      onOpenSettings: () => {},
      onShowShortcuts: () => {},
      onCycleTheme: () => {},
      onToggleDiagnostics: () => {},
      onToggleCinematic: () => {},
    });
    const row = items.find((i) => i.id === "command:toggle-cinematic");
    expect(row?.label).toBe("Toggle cinematic mode");
    expect(row?.group).toBe(ACTIONS_GROUP);
    expect(row?.action).toBeTypeOf("function");
  });

  it("calls back on toggle-cinematic", () => {
    let toggled = 0;
    const items = actionItems({
      onOpenSettings: () => {},
      onShowShortcuts: () => {},
      onCycleTheme: () => {},
      onToggleDiagnostics: () => {},
      onToggleCinematic: () => (toggled += 1),
    });
    items.find((i) => i.id === "command:toggle-cinematic")?.action?.();
    expect(toggled).toBe(1);
  });

  it("offers export-project when asked, found by zip and download", () => {
    expect(rows().map((i) => i.id)).not.toContain("command:export-project");
    let exported = 0;
    const items = actionItems({
      onOpenSettings: () => {},
      onShowShortcuts: () => {},
      onCycleTheme: () => {},
      onToggleDiagnostics: () => {},
      onExportProject: () => (exported += 1),
    });
    const row = items.find((i) => i.id === "command:export-project");
    expect(row?.label).toBe("Export project as zip");
    expect(row?.group).toBe(ACTIONS_GROUP);
    for (const query of ["export", "zip", "download"]) {
      const found = paletteRows(createPaletteIndex(items), query).map(
        (r) => r.item.id,
      );
      expect(found, `${query} must find export-project`).toContain(
        "command:export-project",
      );
    }
    row?.action?.();
    expect(exported).toBe(1);
  });

  it("calls back on toggle-diagnostics, and only there", () => {
    let toggled = 0;
    let themed = 0;
    const items = actionItems({
      onOpenSettings: () => {},
      onShowShortcuts: () => {},
      onCycleTheme: () => (themed += 1),
      onToggleDiagnostics: () => (toggled += 1),
    });
    items.find((i) => i.id === "command:toggle-diagnostics")?.action?.();
    expect(toggled).toBe(1);
    expect(themed).toBe(0);
  });

  it("makes toggle-diagnostics searchable by what the bar shows", () => {
    for (const query of ["diagnostics", "errors", "warnings", "status"]) {
      const found = paletteRows(createPaletteIndex(rows()), query).map(
        (r) => r.item.id,
      );
      expect(found, `${query} must find toggle-diagnostics`).toContain(
        "command:toggle-diagnostics",
      );
    }
  });

  it("calls back on show-shortcuts, and only there", () => {
    let shown = 0;
    let opened = 0;
    const items = actionItems({
      onOpenSettings: () => (opened += 1),
      onShowShortcuts: () => (shown += 1),
      onCycleTheme: () => {},
      onToggleDiagnostics: () => {},
    });
    items.find((i) => i.id === "command:show-shortcuts")?.action?.();
    expect(shown).toBe(1);
    expect(opened).toBe(0);
  });

  it("makes show-shortcuts searchable by its synonyms", () => {
    for (const query of ["shortcuts", "keyboard", "hotkeys", "keybindings"]) {
      const found = paletteRows(createPaletteIndex(rows()), query).map(
        (r) => r.item.id,
      );
      expect(found, `${query} must find show-shortcuts`).toContain(
        "command:show-shortcuts",
      );
    }
  });
});

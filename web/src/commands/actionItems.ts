// Global actions shared by all project pages, plus the modeling-only
// diagram actions. The host supplies navigation and state callbacks.
import type { PaletteItem } from "../components/palette/commandPalette";
import { resolveIcon } from "../iconHelper";

export const ACTIONS_GROUP = "Actions";

/** The "Cycle theme" row, shared with the palette outside a project. */
export function cycleThemeItem(onCycleTheme: () => void): PaletteItem {
  return {
    id: "command:cycle-theme",
    label: "Cycle theme",
    icon: resolveIcon("sun-moon"),
    group: ACTIONS_GROUP,
    // "theme" is on screen; the modes and synonyms are not.
    hint: "dark light netrunner mode appearance theme",
    action: () => {
      onCycleTheme();
    },
  };
}

export function actionItems({
  onOpenSettings,
  onShowShortcuts,
  onCycleTheme,
  onToggleDiagnostics,
  onToggleCinematic,
  onToggleThreadsSidebar,
  onExportProject,
}: {
  onOpenSettings: () => void;
  /** Opens the keyboard shortcuts help (owned by the navbar). */
  onShowShortcuts: () => void;
  onCycleTheme: () => void;
  onToggleDiagnostics: () => void;
  /** Offered only on the modeling page, where the state lives. Omit
   * everywhere else and the row stays out of the palette. */
  onToggleCinematic?: (() => void) | undefined;
  onToggleThreadsSidebar?: (() => void) | undefined;
  /** Downloads the open project's files as a zip. */
  onExportProject?: (() => void) | undefined;
}): PaletteItem[] {
  return [
    {
      id: "command:open-settings",
      label: "Open Application Settings",
      icon: resolveIcon("settings"),
      group: ACTIONS_GROUP,
      // The bare word is on screen already, so the hint carries what it is
      // not: the synonyms a user guesses ("preferences").
      hint: "settings preferences",
      action: () => {
        onOpenSettings();
      },
    },
    {
      id: "command:show-shortcuts",
      label: "Keyboard shortcuts",
      icon: resolveIcon("keyboard"),
      group: ACTIONS_GROUP,
      hint: "help hotkeys keybindings keys cheatsheet",
      action: () => {
        onShowShortcuts();
      },
    },
    cycleThemeItem(onCycleTheme),
    {
      id: "command:toggle-diagnostics",
      label: "Toggle diagnostics",
      icon: resolveIcon("panel-bottom"),
      group: ACTIONS_GROUP,
      // What the panel lists and what toggling does, since a user hunting
      // for it thinks of the errors, not of the word "diagnostics".
      hint: "errors warnings status panel expand collapse",
      action: () => {
        onToggleDiagnostics();
      },
    },
    ...(onExportProject !== undefined
      ? [
          {
            id: "command:export-project",
            label: "Export project as zip",
            icon: resolveIcon("download"),
            group: ACTIONS_GROUP,
            hint: "download save files archive backup",
            action: () => {
              onExportProject();
            },
          },
        ]
      : []),
    ...(onToggleThreadsSidebar !== undefined
      ? [
          {
            id: "command:toggle-threads-sidebar",
            label: "Toggle threads sidebar",
            icon: resolveIcon("messages-square"),
            group: ACTIONS_GROUP,
            hint: "comments discussions panel",
            action: onToggleThreadsSidebar,
          },
        ]
      : []),
    ...(onToggleCinematic !== undefined
      ? [
          {
            id: "command:toggle-cinematic",
            label: "Toggle cinematic mode",
            icon: resolveIcon("clapperboard"),
            group: ACTIONS_GROUP,
            hint: "cinematic isometric gallery tilt 3d",
            action: () => {
              onToggleCinematic();
            },
          },
        ]
      : []),
  ];
}

// The palette's action rows: global commands that are not navigation and
// not files. Offered on every palette scope (modeling / explore / code /
// inventory) — like the page commands, unlike the files.
//
// Opening the settings modal and the keyboard shortcuts help (both owned by
// the navbar, reached via ./settingsRequest and ./shortcutsHelpRequest), cycling the theme (via ThemeState) and expanding or
// collapsing the status bar's diagnostics panel (via
// ./diagnosticsPanelRequest), exporting the project as a zip, plus the
// modeling-only cinematic toggle. Rows are built here and *acted* by the
// host — `actionItems` takes the callbacks, because each of them needs a
// live component graph.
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
  /** Downloads the open project's files as a zip. */
  onExportProject?: (() => void) | undefined;
}): PaletteItem[] {
  return [
    {
      id: "command:open-settings",
      label: "Open settings",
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

// The palette's action rows: global commands that are not navigation and
// not files. Offered on every palette scope (modeling / explore / code /
// inventory) — like the page commands, unlike the files.
//
// Only two rows: opening the settings modal (owned by the navbar, reached
// via ./settingsRequest) and cycling the theme (via ThemeState). Rows are
// built here and *acted* by the host — `actionItems` takes the callbacks,
// because requesting settings and cycling the theme are the two things
// that need a live component graph.
import type { PaletteItem } from "../components/palette/commandPalette";
import { resolveIcon } from "../iconHelper";

export const ACTIONS_GROUP = "Actions";

export function actionItems({
  onOpenSettings,
  onCycleTheme,
  onToggleCinematic,
}: {
  onOpenSettings: () => void;
  onCycleTheme: () => void;
  /** Offered only on the modeling page, where the state lives. Omit
   * everywhere else and the row stays out of the palette. */
  onToggleCinematic?: (() => void) | undefined;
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
      id: "command:cycle-theme",
      label: "Cycle theme",
      icon: resolveIcon("sun-moon"),
      group: ACTIONS_GROUP,
      // "theme" is on screen; the modes and synonyms are not.
      hint: "dark light netrunner mode appearance theme",
      action: () => {
        onCycleTheme();
      },
    },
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

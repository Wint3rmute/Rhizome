// The Code page's layout stores, persisted across reloads: the file sidebar's
// width and hidden flag, and the height of a script's output. Same shared
// shapes as the other pages (see `components/modular_ui/`); only the keys and
// defaults are code-specific.
import { createBottomPanelLayout } from "../../../../../components/modular_ui/bottomPanelLayout";
import { createPaneLayout } from "../../../../../components/modular_ui/paneLayout";

export const codePanes = createPaneLayout({
  key: "rhizome-code-layout:v1",
  defaultLeftWidth: 256,
  defaultRightWidth: 256,
});

/** Clamp bounds of the script output's height, in pixels. */
export const OUTPUT_MIN_HEIGHT = 96;
export const OUTPUT_MAX_HEIGHT = 1000;

/** The height of a script's output below the editor. */
export const outputPanel = createBottomPanelLayout({
  key: "rhizome-script-output-layout:v1",
  defaults: { height: 280, expanded: true },
  minHeight: OUTPUT_MIN_HEIGHT,
  maxHeight: OUTPUT_MAX_HEIGHT,
});

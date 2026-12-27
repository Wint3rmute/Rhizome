// The Flows page's side-panel layout store: the left pane (the Flow list,
// or the steps while editing) and the right pane (highlights and view),
// their widths and hidden flags, persisted across reloads. Same shared
// shape as Modeling, Inventory and Code (see `components/modular_ui/`).
import { createPaneLayout } from "../../../../../components/modular_ui/paneLayout";

export const flowPanes = createPaneLayout({
  key: "rhizome-flows-layout:v1",
  defaultRightWidth: 320,
});

// Hiding navigation for a presentation must not hide the editor's step list.
export const flowEditorPanes = createPaneLayout({
  key: "rhizome-flow-editor-layout:v1",
  defaultRightWidth: 320,
});

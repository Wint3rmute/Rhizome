// The Explore workspace's side-panel layout store: the diagrams sidebar's
// width and hidden flag, persisted across reloads. Same shared shape as
// Modeling, Inventory and Code (see `components/modular_ui/`); only the key
// and the defaults are explore-specific. Defaults match the old fixed sidebar
// (`w-64`).
import { createPaneLayout } from "../../../../../components/modular_ui/paneLayout";

export const explorePanes = createPaneLayout({
  key: "rhizome-explore-layout:v1",
  defaultLeftWidth: 256,
  defaultRightWidth: 256,
});

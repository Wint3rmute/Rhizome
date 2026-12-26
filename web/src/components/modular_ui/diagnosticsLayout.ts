// The diagnostics bottom bar's layout state: the expanded panel's height
// in pixels plus whether the panel is open, persisted across reloads.
import {
  createBottomPanelLayout,
  type BottomPanelLayout,
} from "./bottomPanelLayout";

/** Serializable layout state for the diagnostics bar. */
export type DiagnosticsLayout = BottomPanelLayout;

/** localStorage key holding the JSON-encoded layout. */
export const DIAGNOSTICS_LAYOUT_KEY = "rhizome-diagnostics-layout:v1";

/** Default panel height: the old fixed cap (`max-h-64`). */
const DIAGNOSTICS_DEFAULT_HEIGHT = 256;

/** Minimum panel height: a few rows stay readable. */
export const DIAGNOSTICS_MIN_HEIGHT = 96;

/**
 * Absolute clamp ceiling in pixels; the viewport share usually binds
 * first. Raised so large screens get roomier panels.
 */
export const DIAGNOSTICS_MAX_HEIGHT = 1000;

/** Default layout: closed bar, default panel height. */
export const DIAGNOSTICS_LAYOUT_DEFAULTS: DiagnosticsLayout = {
  height: DIAGNOSTICS_DEFAULT_HEIGHT,
  expanded: false,
};

export const {
  clamp: clampDiagnosticsHeight,
  coerce: coerceDiagnosticsLayout,
  read: readDiagnosticsLayout,
  write: writeDiagnosticsLayout,
  forget: forgetDiagnosticsLayout,
  expand: expandDiagnosticsPanel,
  collapse: collapseDiagnosticsPanel,
  resize: resizeDiagnosticsPanel,
} = createBottomPanelLayout({
  key: DIAGNOSTICS_LAYOUT_KEY,
  defaults: DIAGNOSTICS_LAYOUT_DEFAULTS,
  minHeight: DIAGNOSTICS_MIN_HEIGHT,
  maxHeight: DIAGNOSTICS_MAX_HEIGHT,
});

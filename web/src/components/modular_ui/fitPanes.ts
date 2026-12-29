import { DEFAULT_PANE_MAX_WIDTH, type PaneLayout } from "./paneLayout";
import { SIDE_PANEL_WIDTH_FRACTION } from "./viewport";

const CENTER = 360;
const SPLITTER = 8;
const RAIL = 28;

// Use the actual space beside the app navigation, including on restore.
// Only explicit drags persist widths. Limit both sides together, giving
// spare space to the wider one if the other uses less than half its share.
export function fitPanes(
  width: number,
  layout: PaneLayout,
  two: boolean,
  center = CENTER,
) {
  const available = width || Infinity;
  // Reserve room for tab labels in two-panel workspaces. A single
  // navigation list can be narrower.
  const budget = available - center - SPLITTER * (two ? 2 : 1);
  if (budget < (two ? 2 * 280 : 240)) {
    const drawer = Math.max(0, Math.min(360, available - RAIL));
    return {
      compact: true,
      leftWidth: drawer,
      rightWidth: drawer,
      maxLeft: drawer,
      maxRight: drawer,
    };
  }
  const max = Math.min(
    DEFAULT_PANE_MAX_WIDTH,
    Math.floor(available * SIDE_PANEL_WIDTH_FRACTION),
  );
  const left = layout.leftHidden ? RAIL : Math.min(layout.leftWidth, max);
  const right = !two
    ? 0
    : layout.rightHidden
      ? RAIL
      : Math.min(layout.rightWidth, max);
  const half = Math.floor(budget / 2);
  const leftWidth = Math.min(left, budget - Math.min(right, half));
  const rightWidth = Math.min(right, budget - leftWidth);
  return {
    compact: false,
    leftWidth,
    rightWidth,
    maxLeft: Math.min(max, budget - rightWidth),
    maxRight: Math.min(max, budget - leftWidth),
  };
}

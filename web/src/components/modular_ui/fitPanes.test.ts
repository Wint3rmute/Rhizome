import { describe, expect, it } from "vitest";
import { createPaneLayout } from "./paneLayout";
import { fitPanes } from "./fitPanes";

const layout = createPaneLayout({ key: "fit-test" }).defaults;

describe("workspace sizing", () => {
  it("uses drawers before the diagram or controls are squeezed out", () => {
    for (const width of [390, 640, 768]) {
      expect(fitPanes(width, layout, true).compact).toBe(true);
    }
    expect(fitPanes(700, layout, false).compact).toBe(false);
  });

  it("fits restored widths without overwriting the desktop preferences", () => {
    const saved = { ...layout, leftWidth: 800, rightWidth: 800 };
    const fit = fitPanes(1024, saved, true);
    expect(fit.compact).toBe(false);
    expect(1024 - fit.leftWidth - fit.rightWidth - 16).toBeGreaterThanOrEqual(
      360,
    );
    expect(fitPanes(2200, saved, true).leftWidth).toBe(800);
    expect(fitPanes(1280, layout, true).maxLeft).toBe(512);
  });
});

import { expect, test } from "@playwright/test";
import { createFromExample } from "./helpers";

// Zoom-to-fill announces itself in the activity hint (the canvas's
// bottom-corner "what's happening" label), whether triggered by clicking
// the toolbar button or by pressing F — the same flashActivity path every
// other one-shot action (Undo, hidden rows) uses.
test("zoom to fill flashes a hint via toolbar click and via F", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E zoom to fill hint",
  );
  await page.goto(`/projects/${id}/modeling`);

  const toolbar = page.getByTestId("diagram-toolbar");
  await expect(toolbar).toBeVisible();
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();
  const hint = page.getByTestId("activity-hint");

  await toolbar.getByRole("button", { name: "Zoom to Fill" }).click();
  await expect(hint).toHaveText("Zoomed to fill");

  await page.keyboard.press("f");
  await expect(hint).toHaveText("Zoomed to fill");
});

import { answerAppDialog, projectIdFromUrl } from "./helpers";
import { expect, test } from "./fixtures";

// Inventory's modular workspace: a browser panel on the left, the diagram
// preview in the centre, and the details panel on the right. Panels resize
// by dragging the splitter beside them, hide behind a header button (leaving
// a slim restore rail), and the whole arrangement persists across reloads.
//
// Playwright runs at its 1280px default, which is above the `md` breakpoint
// the side-by-side arrangement needs. Each test gets a fresh browser context
// (fresh localStorage), so every test opens the default layout.
async function openInventory(page, name: string) {
  await page.goto("/");
  const create = page.getByRole("button", { name: "New project" }).first();
  await expect(create).toBeVisible();
  await create.click();
  await answerAppDialog(page, name);
  await expect(page).toHaveURL(/\/projects\/.+\/(code|overview)/);
  const tourDialog = page.locator(".tour-root").getByRole("dialog");
  await expect(tourDialog).toBeVisible();
  await tourDialog.getByRole("button", { name: "Skip" }).click();
  await expect(tourDialog).toBeHidden();
  const id = projectIdFromUrl(page);
  await page.goto(`/projects/${id}/inventory`);
}

async function paneWidth(page, testId: string): Promise<number> {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) throw new Error(`${testId} should be laid out`);
  return box.width;
}

test("inventory resizes panels by dragging their splitter", async ({
  page,
}) => {
  await openInventory(page, "E2E inventory resize");

  const before = await paneWidth(page, "inventory-pane-left");
  const splitter = page.getByTestId("inventory-splitter-left");
  const box = await splitter.boundingBox();
  if (!box) throw new Error("the splitter should be laid out");

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, {
    steps: 5,
  });
  await page.mouse.up();

  const grown = await paneWidth(page, "inventory-pane-left");
  expect(grown).toBeGreaterThan(before + 80);

  // The drag crossed cards and text on its way — none of it may end up
  // selected (the splitter holds a selection guard while dragging).
  const selected = await page.evaluate(
    () => window.getSelection()?.toString() ?? "",
  );
  expect(selected).toBe("");

  // Dragging far past the edge clamps instead of collapsing or exploding.
  const grownBox = await splitter.boundingBox();
  if (!grownBox) throw new Error("the splitter should be laid out");
  await page.mouse.move(
    grownBox.x + grownBox.width / 2,
    grownBox.y + grownBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(-100, grownBox.y + grownBox.height / 2, { steps: 5 });
  await page.mouse.up();

  const clamped = await paneWidth(page, "inventory-pane-left");
  expect(clamped).toBeGreaterThanOrEqual(199);
  expect(clamped).toBeLessThanOrEqual(201);
});

test("inventory splitter answers the keyboard", async ({ page }) => {
  await openInventory(page, "E2E inventory splitter keys");

  const before = await paneWidth(page, "inventory-pane-right");
  const splitter = page.getByRole("slider", {
    name: "Resize details panel",
  });
  await splitter.focus();
  await page.keyboard.press("ArrowLeft");
  const after = await paneWidth(page, "inventory-pane-right");
  // ArrowLeft moves the separator left, which widens the right panel.
  expect(after).toBeGreaterThan(before);
});

test("inventory panels stop at a share of the viewport width", async ({
  page,
}) => {
  await openInventory(page, "E2E inventory viewport cap");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("page has no viewport size");
  const expected = viewport.width * 0.4;

  // Drag far past the edge: the 40%-of-viewport cap binds before the
  // absolute px ceiling does.
  const splitter = page.getByTestId("inventory-splitter-left");
  const box = await splitter.boundingBox();
  if (!box) throw new Error("the splitter should be laid out");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(viewport.width - 10, box.y + box.height / 2, {
    steps: 10,
  });
  await page.mouse.up();

  const width = await paneWidth(page, "inventory-pane-left");
  expect(width).toBeGreaterThanOrEqual(expected - 1);
  expect(width).toBeLessThanOrEqual(expected + 1);
});

test("inventory remembers hidden panels across reloads", async ({ page }) => {
  await openInventory(page, "E2E inventory persist");

  await page.getByRole("button", { name: "Hide Inventory Browser" }).click();
  await expect(page.getByTestId("inventory-pane-left")).toBeHidden();

  await page.reload();
  await expect(page.getByTestId("inventory-pane-left")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Show Inventory Browser" }),
  ).toBeVisible();
  // The other panel is untouched by the reload.
  await expect(page.getByTestId("inventory-pane-right")).toBeVisible();
});

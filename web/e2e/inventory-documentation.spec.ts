import { createNewProject, waitForStored } from "./helpers";
import { expect, test } from "./fixtures";

// Inventory → Docs tab: what is written there lands in the component's
// `docs/<label>.md`, without a Save button. The editor's two modes are covered
// by its stories.
test("inventory writes documentation from the Docs tab", async ({ page }) => {
  const id = await createNewProject(page, "E2E inventory docs");
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  // A fresh definition has no docs file yet.
  await page.getByRole("button", { name: "+ Component" }).click();
  const modal = page.getByTestId("create-component-modal");
  await expect(modal).toBeVisible();
  await modal.locator("#new-comp-name").fill("e2e-docs");
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();
  // Closing the modal precedes the save. A full navigation can cancel it.
  await waitForStored(page, (files) =>
    (files["main.hcl"] ?? "").includes('component "e2e-docs"'),
  );

  await page.goto(`/projects/${id}/inventory`);
  // Systems open by default; the definition lives on the Components tab. Pick
  // it from that list, not off the diagram preview: under load the preview
  // can stay empty, and this spec is about the docs, not the preview.
  await page.getByRole("tab", { name: "Components" }).click();
  await page.getByText("e2e-docs").first().click();
  const viewer = page.getByTestId("inventory-doc-viewer");
  await expect(viewer).toContainText("No documentation yet");
  const edit = page.getByTestId("inventory-doc-edit-button");
  await edit.click();

  // The editor opens empty and takes the focus, so typing starts immediately.
  const editor = page.getByRole("textbox", { name: "Documentation" });
  await expect(editor).toBeFocused();
  await page.getByRole("button", { name: "Heading" }).click();
  await page.keyboard.type("Limits");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Keep it dry.");
  await waitForStored(
    page,
    (files) => files["docs/e2e-docs.md"] === "## Limits\n\nKeep it dry.",
  );

  // Still there after a reload.
  await page.reload();
  await page.getByText("e2e-docs").first().click();
  await expect(viewer.getByRole("heading", { name: "Limits" })).toBeVisible();

  // An existing text opens with the caret at its top, like a file, in both
  // modes. Done right after typing keeps the text.
  await edit.click();
  // The rich text mode takes a moment to load after the reload above.
  const toMarkdown = page.getByRole("button", { name: "Switch to Markdown" });
  await expect(toMarkdown).toBeVisible();
  await expect(editor).toBeFocused();
  await page.keyboard.type("Hard ");
  await toMarkdown.click();
  await expect(editor).toBeFocused();
  await page.keyboard.type("# All\n\n");
  await page.getByTestId("inventory-doc-cancel-button").click();
  await expect(viewer.getByRole("heading", { name: "All" })).toBeVisible();
  await expect(
    viewer.getByRole("heading", { name: "Hard Limits" }),
  ).toBeVisible();
});

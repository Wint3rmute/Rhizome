import { createNewProject, waitForStored } from "./helpers";
import { expect, type Page, test } from "./fixtures";

// Inventory → documentation tab: the "Description" tab shows the component's
// `docs/<label>.md` (rendered Markdown) with a viewer/editor toggle, and
// saving persists to the project's VFS.
//
// The editor has two modes. Its Markdown one is the app's Monaco editor: no
// form value to read, content read off the rendered lines, and typing through
// the keyboard into the focused editor.
async function openInventory(page: Page) {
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
}

/** The doc editor: its Monaco host, and the rendered lines inside it. */
function docEditor(page: Page) {
  const host = page
    .getByTestId("inventory-doc-editor")
    .locator(".monaco-editor");
  return {
    host,
    lines: host.locator(".view-lines"),
    // The element that actually takes keystrokes, by the aria label Monaco
    // gives its input (the default of `ariaLabel`). Not `textarea`: this
    // version also keeps a hidden IME composition textarea that is readonly and
    // never focused.
    input: host.locator('[aria-label="Editor content"]'),
  };
}

test("inventory writes documentation from the Description tab", async ({
  page,
}) => {
  await openInventory(page);
  const pane = page.getByTestId("inventory-detail-pane");
  await expect(pane).toBeVisible();

  // No docs file yet: the Description tab offers to create it.
  const viewer = page.getByTestId("inventory-doc-viewer");
  await expect(viewer).toContainText("No documentation yet");
  await page.getByTestId("inventory-doc-edit-button").click();
  const rich = page.getByRole("textbox", { name: "Documentation" });
  await expect(rich).toBeFocused();
  await page.getByRole("button", { name: "Switch to Markdown" }).click();

  // The editor opens empty and takes the focus, so typing starts immediately.
  const { host, lines, input } = docEditor(page);
  await expect(host).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.type("# E2E widget\n\nDoes **things**.");
  await expect(lines).toContainText("# E2E widget");

  // Links render; they open in a new tab so following one never navigates
  // the workspace away.
  await page.keyboard.press("Enter");
  await page.keyboard.type("[docs](https://example.com/docs)");
  await expect(lines).toContainText("[docs](https://example.com/docs)");

  // No Save button to press: typing pauses, the debounced write lands, and
  // the viewer renders the Markdown — the heading becomes a heading and
  // the bold markers stop being literal text.
  await expect(page.getByTestId("inventory-doc-save-status")).toContainText(
    "Saved",
    { timeout: 10_000 },
  );
  await page.getByTestId("inventory-doc-cancel-button").click();
  await expect(host).toBeHidden();
  await expect(viewer).toBeVisible();
  await expect(
    viewer.getByRole("heading", { name: "E2E widget" }),
  ).toBeVisible();
  await expect(viewer).toContainText("Does things.");
  await expect(page.getByText("**things**")).toBeHidden();
  const docLink = viewer.getByRole("link", { name: "docs" });
  await expect(docLink).toHaveAttribute("href", "https://example.com/docs");
  await expect(docLink).toHaveAttribute("target", "_blank");
  await expect(docLink).toHaveAttribute("rel", "noopener");

  // Persisted to the VFS: still rendered after a reload. Locators are lazy, so
  // `viewer` survives the reload.
  await page.reload();
  await page.getByText("e2e-docs").first().click();
  await expect(viewer).toBeVisible();
  await expect(
    viewer.getByRole("heading", { name: "E2E widget" }),
  ).toBeVisible();

  // Edit reopens prefilled with what was saved — asserted on the rendered
  // lines, which is the only place the content exists in Monaco's DOM.
  await page.getByTestId("inventory-doc-edit-button").click();
  const reopened = docEditor(page);
  await expect(reopened.lines).toContainText("# E2E widget");
  await expect(reopened.lines).toContainText("Does **things**.");

  // Done closes the editor and keeps the text: with auto-save there is no
  // draft to discard, so nothing is lost by leaving.
  await reopened.host.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("kept draft");
  await page.getByTestId("inventory-doc-cancel-button").click();
  await expect(reopened.host).toBeHidden();
  await expect(viewer).toContainText("kept draft");
});

test("inventory documentation is written as rich text", async ({ page }) => {
  await openInventory(page);
  const viewer = page.getByTestId("inventory-doc-viewer");
  await page.getByTestId("inventory-doc-edit-button").click();
  const rich = page.getByRole("textbox", { name: "Documentation" });
  await expect(rich).toBeFocused();
  await page.getByRole("button", { name: "Heading" }).click();
  await page.keyboard.type("Limits");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Keep it dry.");
  await waitForStored(
    page,
    (files) => files["docs/e2e-docs.md"] === "## Limits\n\nKeep it dry.",
  );
  await page.getByTestId("inventory-doc-cancel-button").click();
  await expect(viewer.getByRole("heading", { name: "Limits" })).toBeVisible();

  // An existing text opens with the caret at its top, like a file.
  await page.getByTestId("inventory-doc-edit-button").click();
  await expect(rich).toBeFocused();
  await page.keyboard.type("Hard ");
  await waitForStored(
    page,
    (files) =>
      files["docs/e2e-docs.md"] === "## Hard Limits\n\nKeep it dry.",
  );
  await page.getByTestId("inventory-doc-cancel-button").click();

  // A table is more than the rich text can hold: Markdown opens instead.
  await page.getByTestId("inventory-doc-edit-button").click();
  await page.getByRole("button", { name: "Switch to Markdown" }).click();
  const { lines, input } = docEditor(page);
  await expect(input).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("| a |\n| - |\n| 1 |");
  await expect(lines).toContainText("| 1 |");
  await page.getByRole("button", { name: "Switch to rich text" }).click();
  await expect(
    page.getByText("This text has formatting only Markdown mode can keep."),
  ).toBeVisible();
  await expect(lines).toContainText("| 1 |");
});

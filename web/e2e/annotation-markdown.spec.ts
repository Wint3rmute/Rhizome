import { openNewDiagram } from "./helpers";
import { expect, test } from "./fixtures";

// Markdown annotations render as styled SVG (pure <text>/<tspan>, no
// foreignObject): headings sized+bold, **bold** as font-weight runs,
// lists with bullet prefixes — never the raw `**` source. Notes are edited
// through the Inspector sidebar (text + scale), never a canvas pop-up.
test("markdown note renders styled runs, not raw syntax", async ({ page }) => {
  const canvas = await openNewDiagram(page, "E2E markdown notes");

  await page.getByRole("button", { name: "+ Note" }).click();
  const inspector = page.getByTestId("annotation-inspector");
  await expect(inspector).toBeVisible();
  const editor = page.getByRole("textbox", { name: "Note text" });
  await expect(editor).toBeVisible();
  // The inspector editor autofocuses on open: typing flows straight in.
  await expect(editor).toBeFocused();
  const noteText = canvas.getByText("New note");
  await expect(noteText).toBeVisible();

  await page.keyboard.press("ControlOrMeta+a");
  // Markdown typed into the rich text turns into what it means.
  await page.keyboard.type("# Ingest path\nCarries **raw** events");
  // The canvas re-renders live as the inspector text changes.
  await expect(canvas.getByText("Ingest path")).toBeVisible();
  await expect(canvas.getByText("# Ingest path")).toBeHidden();
  // Tabbing out commits the edit; the inspector keeps showing it.
  // (Tab, not a pointer click: empty-canvas clicks deselect the note and
  // unmount the inspector, and fixed sidebar coordinates shift with scroll.)
  await page.keyboard.press("Tab");
  await expect(editor).not.toBeFocused();
  await expect(inspector).toBeVisible();

  // Heading renders without the `# ` marker, bold run carries font-weight.
  await expect(canvas.getByText("Ingest path")).toBeVisible();
  const bold = canvas.getByText("raw");
  await expect(bold).toBeVisible();
  await expect(bold).toHaveAttribute("font-weight", "bold");
  await expect(canvas.getByText("**raw**")).toBeHidden();

  // A bullet list renders with a bullet prefix, not `- ` source.
  await page.getByRole("button", { name: "+ Note" }).click();
  const editor2 = page.getByRole("textbox", { name: "Note text" });
  await expect(editor2).toBeVisible();
  // Waiting on focus (not just visibility) is what keeps this deterministic:
  // the inspector is already mounted from the note above, so `toBeVisible`
  // passes without waiting for anything. `+ Note` defers its autofocus by a
  // tick (`addAnnotationHandler` -> `tick().then(focusText)`), and under load
  // that tick can resolve *after* the Escape below — re-focusing the field and
  // failing the `not.toBeFocused` assertion. Asserting the documented autofocus
  // synchronises on it, exactly as the first note does above.
  await expect(editor2).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("- fast\nslow");
  // Escape commits the edit and leaves the field.
  await page.keyboard.press("Escape");
  await expect(editor2).not.toBeFocused();
  await expect(canvas.getByText("fast")).toBeVisible();
  await expect(canvas.getByText("- fast")).toBeHidden();
  // Picking the first note again shows its own text, not this one's.
  // By position: a note's hit area covers its text, and the notes overlap.
  const line = await canvas.getByText("raw").boundingBox();
  if (!line) throw new Error("note has no bounding box");
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await expect(editor).toContainText("Carries raw events");
});

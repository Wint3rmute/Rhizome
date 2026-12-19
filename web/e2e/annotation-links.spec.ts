import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { createFromExample, editProjectFiles } from "./helpers";

// Markdown links in diagram notes are real SVG <a> elements that open in a
// new tab. Read-only diagrams (explore, inventory) open them on a plain
// click; the modeling canvas keeps a plain click for selecting/dragging the
// note and opens the link on Ctrl/Cmd+click.
const TARGET = "https://example.com/issues/42";

async function droneWithLinkedNote(page: Page, name: string): Promise<string> {
  const id = await createFromExample(page, /Quadcopter Drone/, name);
  await editProjectFiles(page, id, (files) => {
    const view = files.get("views/drone.hcl");
    if (view == null) throw new Error("drone example has no views/drone.hcl");
    // Append a note to the end of the view block, left of the drawing
    // (clear of the floating toolbar along the top edge).
    files.set(
      "views/drone.hcl",
      view.replace(
        /\}\s*$/,
        `  annotation {
    x    = -320
    y    = 950
    text = "Tracked in [issue #42](${TARGET})"
  }
}
`,
      ),
    );
  });
  // The popup must not reach the network.
  await page
    .context()
    .route(`${TARGET}*`, (route) =>
      route.fulfill({ contentType: "text/plain", body: "issue 42" }),
    );
  return id;
}

test("a read-only diagram opens a note link in a new tab", async ({ page }) => {
  const id = await droneWithLinkedNote(page, "E2E embed note link");
  await page.goto(`/projects/${id}/embed/drone.hcl`);

  const link = page.getByTestId("annotation-link");
  await expect(link).toHaveAttribute("href", TARGET);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "external noopener noreferrer");

  const popup = page.waitForEvent("popup");
  await link.click();
  await expect(await popup).toHaveURL(TARGET);
  // The diagram itself stays where it was.
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/embed/drone.hcl`));
});

test("modeling opens a note link only on Ctrl/Cmd+click", async ({ page }) => {
  const id = await droneWithLinkedNote(page, "E2E modeling note link");
  await page.goto(`/projects/${id}/modeling/drone.hcl`);
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();

  const link = page.getByTestId("annotation-link");
  await expect(link).toHaveAttribute("href", TARGET);

  // The tab opens without an opener (noopener): watch the context's pages.
  const context = page.context();
  // A plain click selects the note (its inspector opens), no tab.
  await link.click();
  await expect(page.getByTestId("annotation-inspector")).toBeVisible();
  expect(context.pages()).toHaveLength(1);

  const opened = context.waitForEvent("page");
  await link.click({ modifiers: ["ControlOrMeta"] });
  await expect(await opened).toHaveURL(TARGET);
});

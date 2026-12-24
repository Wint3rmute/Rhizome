import { expect, test } from "./fixtures";
import { createFromExample, createNewProject } from "./helpers";

test("overview gallery steps through the views and opens one in Modeling", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E overview gallery",
  );
  await page.goto(`/projects/${id}/overview`);

  const gallery = page.getByTestId("overview-gallery");
  const name = gallery.getByTestId("gallery-view-name");
  const counter = gallery.getByTestId("gallery-counter");
  await expect(counter).toHaveText(/^1 \/ \d+$/);
  const total = Number((await counter.textContent())?.split("/")[1]?.trim());
  expect(total).toBeGreaterThan(1);
  const first = (await name.textContent()) ?? "";

  // The read-only picture of the shown view is drawn.
  await expect(gallery.locator("svg.diagram-stage")).toBeVisible();
  // Flat 2D, not the cinematic tilt.
  await expect(gallery.locator("svg.diagram-cinematic")).toHaveCount(0);

  // The footer switch tilts the picture into cinematic mode and back.
  const cinematic = gallery.getByRole("button", { name: "Cinematic mode" });
  await cinematic.click();
  await expect(gallery.locator("svg.diagram-cinematic")).toBeVisible();
  await cinematic.click();
  await expect(gallery.locator("svg.diagram-cinematic")).toHaveCount(0);

  // The grid switch next to it hides the background grid and brings it back.
  const grid = gallery.getByRole("button", { name: "Grid" });
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  await expect(gallery.getByTestId("diagram-grid")).toBeVisible();
  await grid.click();
  await expect(grid).toHaveAttribute("aria-pressed", "false");
  await expect(gallery.getByTestId("diagram-grid")).toHaveCount(0);
  await grid.click();
  await expect(gallery.getByTestId("diagram-grid")).toBeVisible();

  // Autoplay holds while the pointer is on the picture, but keeps running
  // over the footer controls.
  // (The e2e browser prefers reduced motion, where it never autoplays, so
  // allow motion for this check and restore it after.)
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const progress = gallery.locator(".gallery-progress");
  await gallery.getByTestId("gallery-stage").hover();
  await expect(progress).toHaveCount(0);
  await gallery.getByTestId("gallery-cinematic-toggle").hover();
  await expect(progress).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(progress).toHaveCount(0);

  // Full screen covers the viewport; Escape restores it.
  const maximize = gallery.getByTestId("gallery-maximize");
  await expect(maximize).not.toHaveClass(/btn-primary/);
  await maximize.click();
  // Marked active while maximised, like the cinematic and grid switches.
  await expect(maximize).toHaveClass(/btn-primary/);
  const viewport = page.viewportSize();
  const box = await gallery.boundingBox();
  expect(box?.width).toBe(viewport?.width);
  expect(box?.height).toBe(viewport?.height);
  await page.keyboard.press("Escape");
  await expect(
    gallery.getByRole("button", { name: "Full screen" }),
  ).toBeVisible();

  await gallery.getByRole("button", { name: "Next view" }).click();
  await expect(counter).toHaveText(`2 / ${String(total)}`);
  await expect(name).not.toHaveText(first);

  await gallery.getByRole("button", { name: "Previous view" }).click();
  await expect(counter).toHaveText(`1 / ${String(total)}`);
  await expect(name).toHaveText(first);

  // Previous from the first view wraps round to the last.
  await gallery.getByRole("button", { name: "Previous view" }).click();
  await expect(counter).toHaveText(`${String(total)} / ${String(total)}`);

  // Arrow keys step it too, while focus is inside the gallery.
  await page.keyboard.press("ArrowRight");
  await expect(counter).toHaveText(`1 / ${String(total)}`);

  // Under reduced motion it never advances on its own (the e2e browser
  // runs with prefers-reduced-motion), and the play/pause toggle still works.
  const pause = gallery.getByRole("button", { name: "Pause gallery" });
  await pause.click();
  await expect(
    gallery.getByRole("button", { name: "Play gallery" }),
  ).toBeVisible();

  await gallery.getByTestId("gallery-open-view").click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/modeling/${first}(\\.hcl)?$`),
  );
});

test("overview lists the model as a tree that opens Inventory", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E overview tree",
  );
  await page.goto(`/projects/${id}/overview`);

  const tree = page.getByTestId("overview-component-tree");
  // Systems are roots with their placed components nested under them.
  await expect(tree.getByRole("button", { name: "quadcopter" })).toBeVisible();
  // The drone is placed in more than one system (quadcopter and mission),
  // so its parts show up once per placement.
  await expect(
    tree.getByRole("button", { name: "flight-controller" }).first(),
  ).toBeVisible();

  // Reusable definitions sit under one collapsed "Definitions" node: the
  // placed instances (one per system that places the drone) are the only
  // "battery" rows until it is opened, which adds the definition's own rows.
  await expect(tree.getByRole("button", { name: "Definitions" })).toBeVisible();
  const batteries = tree.getByRole("button", { name: "battery" });
  await expect(batteries).toHaveCount(2);
  const definitionsRow = tree
    .locator("li")
    .filter({ has: page.getByRole("button", { name: "Definitions" }) })
    .first();
  await definitionsRow.getByRole("button", { name: "Expand" }).first().click();
  await expect.poll(() => batteries.count()).toBeGreaterThan(2);

  // A placed instance (systems come first) opens the definition it was
  // sourced from.
  await tree.getByRole("button", { name: "flight-controller" }).first().click();
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/inventory/flight-controller$`),
  );
});

test("overview gallery invites a first view in a new project", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E overview empty");
  await page.goto(`/projects/${id}/overview`);

  await expect(page.getByTestId("gallery-empty")).toBeVisible();
  await expect(
    page.getByTestId("gallery-empty").getByRole("link", {
      name: "Open Modeling",
    }),
  ).toBeVisible();
});

test("the open mobile sidebar covers the page below it", async ({ page }) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E mobile sidebar layering",
  );
  await page.setViewportSize({ width: 390, height: 844 });

  for (const [path, control] of [
    ["overview", page.getByRole("toolbar", { name: "Gallery controls" })],
    ["modeling", page.getByTestId("diagnostics-status-bar")],
  ] as const) {
    await page.goto(`/projects/${id}/${path}`);
    await expect(control).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    const sidebar = page.getByRole("navigation", { name: "Application" });
    await expect(sidebar).toBeVisible();

    // Every point of the sidebar shows the sidebar. The page below is inert,
    // which hides it from hit testing but not from view, so lift that first.
    const covering = await sidebar.evaluate((nav) => {
      const content = document.querySelector(".drawer-content");
      content?.removeAttribute("inert");
      const { left, top, right, bottom } = nav.getBoundingClientRect();
      const found = new Set<string>();
      for (let y = top + 4; y < bottom; y += 8) {
        for (let x = left + 4; x < right; x += 8) {
          const hit = document.elementFromPoint(x, y);
          if (hit && !nav.contains(hit)) found.add(hit.outerHTML.slice(0, 120));
        }
      }
      content?.setAttribute("inert", "");
      return [...found];
    });
    expect(covering, `drawn over the sidebar on ${path}`).toEqual([]);
  }
});

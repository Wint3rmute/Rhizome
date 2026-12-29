import { expect, test } from "./fixtures";
import { createFromExample } from "./helpers";

// The Overview gallery cycles through the views on its own, holds while the
// pointer is on the picture, and never cycles under reduced motion. Stories
// run with reduced motion on, so this one stays here; the rest of the page
// is checked in `overview/OverviewPage.stories.ts`.
test("overview gallery cycles unless held or asked not to move", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E overview gallery",
  );
  await page.goto(`/projects/${id}/overview`);
  const gallery = page.getByTestId("overview-gallery");
  await expect(gallery.getByTestId("gallery-counter")).toHaveText(/^1 \/ \d+$/);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const progress = gallery.locator(".gallery-progress");
  await gallery.getByTestId("gallery-stage").hover();
  await expect(progress).toHaveCount(0);
  await gallery.getByTestId("gallery-cinematic-toggle").hover();
  await expect(progress).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(progress).toHaveCount(0);
});

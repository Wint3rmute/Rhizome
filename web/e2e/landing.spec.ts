import { expect, test } from "./fixtures";

// `/` is always the landing page and `/projects` is always the projects list:
// what an address shows no longer depends on whether projects exist. The
// landing offers four ways in (a 2x2 grid on desktop), one of which leads to the
// list.

const HERO = /Model your system architecture and verify it\./;

test("navbar logo returns home from the projects list", async ({ page }) => {
  await page.goto("/projects");
  await page.getByRole("link", { name: "Rhizome", exact: true }).click();
  await expect(page.getByText(HERO)).toBeVisible();
});

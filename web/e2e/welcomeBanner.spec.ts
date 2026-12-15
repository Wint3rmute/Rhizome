import { createHash } from "node:crypto";
import { expect, test } from "./fixtures";

const markdown = "**Welcome** [unsafe](javascript:alert(1))";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

test.use({ welcomeBanner: markdown });

test("dismissal lasts until the welcome Markdown changes", async ({ page }) => {
  const endpoint = "/api/welcome-banner";
  const response = await page.request.get(endpoint);
  expect(await response.json()).toEqual({ markdown, hash: hash(markdown) });

  await page.goto("/");
  const banner = page.getByRole("region", { name: "Welcome banner" });
  await expect(banner.locator("strong")).toHaveText("Welcome");
  await expect(banner.locator("a")).not.toHaveAttribute("href");
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toBeHidden();

  const dismissedHash = () =>
    page.evaluate(() => localStorage.getItem("rhizome.dismissedWelcomeBanner"));
  expect(await dismissedHash()).toBe(hash(markdown));

  const loaded = page.waitForResponse("**" + endpoint);
  await page.reload();
  await (await loaded).finished();
  await expect(banner).toBeHidden();

  const updated = "New announcement";
  await page.route("**" + endpoint, (route) =>
    route.fulfill({ json: { markdown: updated, hash: hash(updated) } }),
  );
  await page.reload();
  await expect(banner).toContainText(updated);
  await banner.getByRole("button", { name: "Dismiss" }).click();
  expect(await dismissedHash()).toBe(hash(updated));
});

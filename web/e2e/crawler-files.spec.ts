import { expect, test } from "./fixtures";

// Files crawlers and audits (Lighthouse) fetch by well-known path must be
// served as themselves, not swallowed by the SPA's HTML fallback.

test("robots.txt is a plain-text robots file", async ({ request }) => {
  const response = await request.get("/robots.txt");
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("text/plain");
  const body = await response.text();
  expect(body).toContain("User-agent: *");
  expect(body).not.toContain("<!doctype");
});

test("ARD manifest is valid JSON with entries", async ({ request }) => {
  const response = await request.get("/.well-known/ard.json");
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain("application/json");
  const manifest = (await response.json()) as { entries: unknown[] };
  expect(manifest.entries.length).toBeGreaterThan(0);
});

test("pages carry a meta description", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    /\S/,
  );
});

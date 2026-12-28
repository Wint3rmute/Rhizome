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

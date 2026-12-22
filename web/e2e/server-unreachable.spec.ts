import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// The shipped app belongs to its server: while the API does not answer it
// says so, and never keeps projects in the browser instead.
test.use({ serverMode: "folder" });

test.beforeEach(async ({ dataDir }) => {
  await mkdir(join(dataDir, "drone"), { recursive: true });
  await writeFile(join(dataDir, "drone", "main.hcl"), 'system "quad" {}\n');
});

/** Fails every request to `url` until the returned function is called. */
async function takeDown(page: Page, url: string): Promise<() => void> {
  let down = true;
  await page.route(url, (route) =>
    down ? route.fulfill({ status: 502, body: "" }) : route.fallback(),
  );
  return () => {
    down = false;
  };
}

test("a server that is down at start-up is reported, then opened", async ({
  page,
}) => {
  const bringUp = await takeDown(page, "**/api/**");
  await page.goto("/projects");
  const notice = page.getByTestId("server-unreachable");
  await expect(notice).toBeVisible();
  await expect(page.getByTestId("projects-page")).toHaveCount(0);

  // Still down: the button asks again and the notice stays.
  const failed = page.waitForResponse("**/api/instance");
  await notice.getByRole("button", { name: "Try again" }).click();
  expect((await failed).status()).toBe(502);
  await expect(notice.getByRole("button", { name: "Try again" })).toBeEnabled();

  // Back: the page opens on its own.
  bringUp();
  await expect(page.getByText("drone").first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(notice).toHaveCount(0);
});

for (const [path, loaded] of [
  ["/projects", "projects-page"],
  ["/projects/local/drone/code", "diagnostics-status-bar"],
] as const) {
  test(`${path} offers a retry when its data does not load`, async ({
    page,
  }) => {
    const bringUp = await takeDown(page, "**/api/projects");
    await page.goto(path);
    const notice = page.getByTestId("load-failed");
    await expect(notice).toBeVisible();
    bringUp();
    await notice.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId(loaded)).toBeVisible();
    await expect(notice).toHaveCount(0);
  });
}

test("closing asks first while an edit is not saved", async ({ page }) => {
  const asked: string[] = [];
  let leave = false;
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void (leave ? dialog.accept() : dialog.dismiss());
  });
  await page.goto("/projects/local/drone/code");
  const editor = page.locator(".monaco-editor .view-lines");
  await expect(editor).toContainText("quad");

  // The save fails: the edit is only on this page.
  await page.route("**/files", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("# kept-here");
  const cell = page
    .getByTestId("diagnostics-status-bar")
    .getByTestId("net-activity");
  await expect(cell).toHaveAttribute("data-state", "unsaved");
  // Staying keeps the edit. The navigation is cancelled, so no one waits.
  await page.evaluate(() => {
    setTimeout(() => {
      location.reload();
    }, 0);
  });
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await expect(editor).toContainText("kept-here");
  leave = true;
});

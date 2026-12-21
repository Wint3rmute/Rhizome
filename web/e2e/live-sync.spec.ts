import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { answerAppDialog, editProjectFiles } from "./helpers";
import { expect, test } from "./fixtures";

// Open tabs follow the project over the server's live socket: an edit, the
// lock changing hands and a deletion reach every other tab at once, with no
// polling in between.
test.use({ serverMode: "folder" });

/** How soon another tab must show a change: well under the old 4 s poll. */
const AT_ONCE = { timeout: 1_000 };

test("another tab sees edits, the lock and a deletion at once", async ({
  page,
  browser,
  baseURL,
  dataDir,
}) => {
  await mkdir(join(dataDir, "drone"), { recursive: true });
  await writeFile(
    join(dataDir, "drone", "main.hcl"),
    'system "quad" {\n  full_name = "Quadcopter"\n}\n',
  );

  // The editor and a watcher, in browsers of their own.
  await page.goto("/projects/local/drone/code");
  await expect(page.locator(".monaco-editor .view-lines")).toContainText(
    "Quadcopter",
  );
  const watcher = await (await browser.newContext({ baseURL })).newPage();
  await watcher.goto("/projects/local/drone/code");
  const code = watcher.locator(".monaco-editor .view-lines");
  await expect(code).toContainText("Quadcopter");
  const badge = watcher.getByTestId("lock-badge").getByRole("button").first();
  await expect(badge).toHaveAttribute("aria-label", "Not locked");

  // The editor saves: the watcher's badge and code follow.
  await editProjectFiles(page, "local/drone", (files) => {
    files.set("main.hcl", 'system "quad" {\n  full_name = "Hexacopter"\n}\n');
  });
  await expect(badge).toHaveAttribute("aria-label", /^Locked by /, AT_ONCE);
  await expect(code).toContainText("Hexacopter", AT_ONCE);

  // The editor lets go.
  const identity = await page.evaluate(() => ({
    "x-rhizome-tab": window.sessionStorage.getItem("rhizome-tab") ?? "",
    "x-rhizome-csrf": "1",
  }));
  const released = await page.request.post(
    "/api/projects/local/drone/release",
    { headers: identity },
  );
  expect(released.status()).toBe(204);
  await expect(badge).toHaveAttribute("aria-label", "Not locked", AT_ONCE);

  // The editor deletes the project: the watcher is sent to the list.
  await page.goto("/projects/local/drone/settings");
  await page.getByRole("button", { name: "Delete project" }).click();
  await answerAppDialog(page);
  await expect(page).toHaveURL(/\/projects$/);
  await expect(watcher).toHaveURL(/\/projects$/, AT_ONCE);
  await expect(watcher.getByText("This project was deleted")).toBeVisible();
});

test("an edit made outside the app reaches an open tab at once", async ({
  page,
  dataDir,
}) => {
  const main = join(dataDir, "drone", "main.hcl");
  await mkdir(join(dataDir, "drone"), { recursive: true });
  await writeFile(main, 'system "quad" {\n  full_name = "Quadcopter"\n}\n');
  await page.goto("/projects/local/drone/code");
  const code = page.locator(".monaco-editor .view-lines");
  await expect(code).toContainText("Quadcopter");
  // Give the server a moment to start watching the folder.
  await expect(
    page.getByRole("button", { name: /^Connection: Live/ }),
  ).toBeVisible();

  // Another program (a text editor, git pull) changes the file.
  await writeFile(main, 'system "quad" {\n  full_name = "Octocopter"\n}\n');
  await expect(code).toContainText("Octocopter", AT_ONCE);
});

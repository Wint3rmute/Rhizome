import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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
  await expect(watcher.getByText(/^Project locked by /)).toBeVisible();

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

  // Also while this tab holds the project; its own saves reload nothing.
  await code.click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("# mine");
  await expect.poll(() => readFile(main, "utf8")).toContain("# mine");
  await expect(
    page.getByTestId("lock-badge").getByRole("button").first(),
  ).not.toHaveAttribute("aria-label", "Not locked");
  // Its own lock is no news to it.
  await expect(page.getByText(/^Project locked by /)).toHaveCount(0);
  await page.keyboard.type(" too");
  await expect.poll(() => readFile(main, "utf8")).toContain("# mine too");
  await writeFile(main, 'system "quad" {\n  full_name = "Hexacopter"\n}\n');
  await expect(code).toContainText("Hexacopter", AT_ONCE);
  await expect(code).not.toContainText("mine");
});

test("a change heard on one page is there on the next one", async ({
  page,
  dataDir,
}) => {
  const main = join(dataDir, "drone", "main.hcl");
  const model = (label: string) =>
    `component "${label}" {}\nsystem "home" {\n  instance "${label}" { source = "${label}" }\n}\n`;
  await mkdir(join(dataDir, "drone", "views"), { recursive: true });
  await writeFile(
    join(dataDir, "drone", "views", "main.hcl"),
    'view "main" {\n  system = "home"\n}\n',
  );
  await writeFile(main, model("mine"));
  await page.goto("/projects/local/drone/overview");
  await expect(
    page.getByRole("button", { name: /^Connection: Live/ }),
  ).toBeVisible();
  for (const [link, label] of [
    ["Inventory", "first"],
    ["Code", "second"],
    ["Modeling", "third"],
  ] as const) {
    // Navigate right after the change, not once this page shows it.
    await writeFile(main, model(label));
    await page.getByRole("link", { name: link, exact: true }).first().click();
    await expect(page.getByText(label).first()).toBeAttached();
  }
});

test("typing on top of a refused save does not overwrite the other edit", async ({
  page,
  dataDir,
}) => {
  const main = join(dataDir, "drone", "main.hcl");
  const outside = 'system "quad" {\n  full_name = "Octocopter"\n}\n';
  await mkdir(join(dataDir, "drone"), { recursive: true });
  await writeFile(main, 'system "quad" {\n  full_name = "Quadcopter"\n}\n');
  await page.goto("/projects/local/drone/code");
  const code = page.locator(".monaco-editor .view-lines");
  await expect(code).toContainText("Quadcopter");

  // The first save leaves with the old version and is held on its way.
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let saves = 0;
  await page.route("**/api/projects/local/drone/files*", async (route) => {
    if (route.request().method() !== "GET") {
      saves += 1;
      if (saves === 1) await held;
    }
    await route.continue();
  });
  await code.click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("# mine");
  await expect.poll(() => saves).toBe(1);

  // Meanwhile the file changes elsewhere, and more is typed here.
  await writeFile(main, outside);
  await page.keyboard.type(" and more");
  release();

  await expect(
    page.getByText("The project changed elsewhere, so it was reloaded"),
  ).toBeVisible();
  await expect(code).toContainText("Octocopter");
  await expect(code).not.toContainText("mine");
  // Longer than the editor waits before it saves the rest of a burst.
  await page.waitForTimeout(1_000);
  expect(await readFile(main, "utf8")).toBe(outside);

  // An edit made after the reload is saved as usual.
  await code.click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("# later");
  await expect.poll(() => readFile(main, "utf8")).toBe(`# later${outside}`);
});

test("edits of a project that was deleted can be saved as a new one", async ({
  page,
  dataDir,
}) => {
  await mkdir(join(dataDir, "drone"), { recursive: true });
  await writeFile(
    join(dataDir, "drone", "main.hcl"),
    'system "quad" {\n  full_name = "Quadcopter"\n}\n',
  );
  await page.goto("/projects/local/drone/code");
  const code = page.locator(".monaco-editor .view-lines");
  await expect(code).toContainText("Quadcopter");

  // The save never arrives, and meanwhile the project goes away.
  let lost = "";
  await page.route("**/api/projects/local/drone/files*", async (route) => {
    if (route.request().method() === "GET") return route.continue();
    lost = route.request().postData() ?? "";
    return route.abort();
  });
  await code.click();
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("# mine");
  await expect.poll(() => lost).toContain("# mine");
  await rm(join(dataDir, "drone"), { recursive: true });

  await expect(page).toHaveURL(/\/projects$/);
  const notice = page.getByRole("alert").filter({ hasText: "unsaved edits" });
  // Changing one's mind keeps them.
  await notice.getByRole("button", { name: "Save as a new project" }).click();
  await answerAppDialog(page, null);
  await notice.getByRole("button", { name: "Save as a new project" }).click();
  await answerAppDialog(page, "Rescued");
  await expect(page).toHaveURL(/\/projects\/local\/rescued\//);
  await expect(notice).toHaveCount(0);
  await expect
    .poll(() => readFile(join(dataDir, "rescued", "main.hcl"), "utf8"))
    .toContain("# mine");
});

test("a moved node sends and fetches only its view file", async ({
  page,
  browser,
  baseURL,
  dataDir,
}) => {
  await cp(
    join(import.meta.dirname, "../../examples/weather-service"),
    join(dataDir, "weather"),
    { recursive: true },
  );
  const view = "/projects/local/weather/modeling/collapsed.hcl";
  const files = "/api/projects/local/weather/files";

  const watcher = await (await browser.newContext({ baseURL })).newPage();
  await watcher.goto(view);
  const watched = watcher.getByTestId("diagram-canvas").getByText("user");
  await expect(watched.first()).toBeVisible();
  const reads: string[] = [];
  watcher.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === files) reads.push(url.search);
  });

  await page.goto(view);
  const label = page.getByTestId("diagram-canvas").getByText("user").first();
  await expect(label).toBeVisible();
  const box = await label.boundingBox();
  if (!box) throw new Error("the node has no box");
  const before = (await watched.first().boundingBox())?.x ?? 0;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const saved = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === files && request.method() !== "GET",
  );
  await page.keyboard.press("ArrowRight");
  const request = await saved;

  // Only the view's layout goes up …
  expect(request.method()).toBe("PATCH");
  const body = request.postDataJSON() as { changes: Record<string, string> };
  expect(Object.keys(body.changes)).toEqual(["views/collapsed.hcl"]);
  expect(body.changes["views/collapsed.hcl"]).toContain('node "app/user"');

  // … and only it comes down to the other tab, which shows the move.
  await expect
    .poll(async () => (await watched.first().boundingBox())?.x ?? 0, AT_ONCE)
    // The canvas is zoomed to fit, so the step is not 10 px here.
    .toBeGreaterThan(before + 1);
  expect(reads).toEqual([`?path=${encodeURIComponent("views/collapsed.hcl")}`]);
});

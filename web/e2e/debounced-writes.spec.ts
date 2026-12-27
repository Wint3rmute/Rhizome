import { expect, type Page, test } from "./fixtures";
import { createNewProject, answerAppDialog } from "./helpers";

// Every VFS mutation uploads the project, so the two high-frequency write
// sources (the code editor's keystrokes, the canvas's drag ticks) are
// debounced: a burst must collapse into *leading plus one trailing* persisted
// writes — the first change uploads at once (locking the project), the rest
// collapse into a single trailing write — and switching away mid-burst must
// not swallow the tail of it.
//
// Writes are counted by recording every project upload the app sends (a
// whole-tree `PUT` or a `PATCH` of the changed files) and reading the file's
// content out of each one: a rewrite of identical content isn't a write, so
// the count is of real changes to that one file.
const VIEW = "views/main.hcl";
const MAIN = "main.hcl";

const uploads = new WeakMap<Page, { path: string; content?: string }[][]>();

async function instrumentVfsWrites(page: Page): Promise<void> {
  const sent: { path: string; content?: string }[][] = [];
  uploads.set(page, sent);
  page.on("request", (request) => {
    if (!request.url().endsWith("/files")) return;
    if (request.method() === "PUT") {
      const body = request.postDataJSON() as {
        files: { path: string; content?: string }[];
      };
      sent.push(body.files);
    } else if (request.method() === "PATCH") {
      const body = request.postDataJSON() as {
        changes: Record<string, string | null>;
      };
      sent.push(
        Object.entries(body.changes).map(([path, content]) =>
          content === null ? { path } : { path, content },
        ),
      );
    }
  });
  return Promise.resolve();
}

// Every distinct content `path` was persisted with, in write order.
function persistedVersions(page: Page, path: string): Promise<string[]> {
  const versions: string[] = [];
  let previous: string | null = null;
  for (const files of uploads.get(page) ?? []) {
    const content = files.find((f) => f.path === path)?.content ?? null;
    if (content === null || content === previous) continue;
    previous = content;
    versions.push(content);
  }
  return Promise.resolve(versions);
}

async function lastPersisted(page: Page, path: string): Promise<string> {
  return (await persistedVersions(page, path)).at(-1) ?? "";
}

function xOf(layout: string): number {
  // The serializer aligns the `=` signs, hence the loose spacing.
  const match = /^\s*x\s*=\s*(-?\d+)/m.exec(layout);
  if (match?.[1] === undefined) {
    throw new Error(`no node position in layout:\n${layout}`);
  }
  return Number(match[1]);
}

async function openDiagram(page: Page, name: string): Promise<string> {
  const id = await createNewProject(page, name);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();
  return id;
}

async function createComponent(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "+ Component" }).click();
  const modal = page.getByTestId("create-component-modal");
  await expect(modal).toBeVisible();
  await modal.locator("#new-comp-name").fill(label);
  await modal.getByRole("button", { name: "Create definition" }).click();
  await expect(modal).toBeHidden();
  await expect(
    page.getByTestId("diagram-canvas").getByText(label).first(),
  ).toBeVisible();
}

test("a burst of canvas nudges persists as a single layout write", async ({
  page,
}) => {
  await instrumentVfsWrites(page);
  await openDiagram(page, "E2E debounce canvas");
  await createComponent(page, "e2e-debounce");

  const canvas = page.getByTestId("diagram-canvas");
  const label = canvas.getByText("e2e-debounce").first();
  const box = await label.boundingBox();
  if (!box) throw new Error("created node has no bounding box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("node-inspector")).toBeVisible();

  // Creating the node scheduled a layout write of its own; wait for it, then
  // wait out the 100ms leading-edge cooldown so the burst below starts idle.
  // A persisted leading write does not mean the cooldown has expired: if
  // press #1 lands inside the creation window, the whole burst collapses
  // into that window's single trailing write (count 1 instead of 2).
  await expect.poll(() => lastPersisted(page, VIEW)).toContain("e2e-debounce");
  await page.waitForTimeout(300);
  const before = await persistedVersions(page, VIEW);

  const startX = xOf(before[before.length - 1] ?? "");
  for (let press = 0; press < 5; press++) {
    await page.keyboard.press("ArrowRight");
  }

  // The persisted layout catches up with the canvas — the first nudge writes
  // immediately (leading edge) and the rest of the burst collapses into one
  // trailing write carrying the final position rather than an intermediate one.
  await expect
    .poll(async () => xOf(await lastPersisted(page, VIEW)))
    .toBe(startX + 50);
  const added = await persistedVersions(page, VIEW);
  expect(added.length - before.length).toBe(2);
  expect(xOf(added[before.length] ?? "")).toBe(startX + 10);
});

test("a burst of typing persists as a single file write", async ({ page }) => {
  await instrumentVfsWrites(page);
  const id = await createNewProject(page, "E2E debounce typing");
  await page.goto(`/projects/${id}/code`);
  await expect(page.locator(".monaco-editor")).toBeVisible();

  const before = await persistedVersions(page, MAIN);

  await page.locator(".monaco-editor").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n# burst", { delay: 0 });

  // Leading edge: the first character is already persisted, well inside the
  // 700ms trailing window. The rest of the burst collapses into one trailing
  // write, so the burst persists as exactly two versions.
  await expect
    .poll(() => lastPersisted(page, MAIN), { timeout: 200 })
    .not.toEqual(before.at(-1) ?? "");
  await expect.poll(() => lastPersisted(page, MAIN)).toContain("# burst");
  expect((await persistedVersions(page, MAIN)).length - before.length).toBe(2);
});

test("a change on the canvas shows after an edit of the same file", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E edit then model");
  await page.goto(`/projects/${id}/code`);
  await page.locator(".monaco-editor").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n# typed", { delay: 0 });

  // In the same tab: the editor's text must not hide what is saved after it.
  await page.getByRole("link", { name: "Modeling" }).first().click();
  await expect(page.getByTestId("diagram-canvas")).toBeVisible();
  await createComponent(page, "after-typing");
});

test("switching files mid-burst persists the edit instead of losing it", async ({
  page,
}) => {
  await instrumentVfsWrites(page);
  const id = await createNewProject(page, "E2E debounce switch");
  await page.goto(`/projects/${id}/code`);
  await expect(page.locator(".monaco-editor")).toBeVisible();

  // A second file, so switching away is a real switch.
  await page.getByRole("button", { name: "+ File" }).click();
  await answerAppDialog(page, "second.hcl");
  await expect(page.getByRole("button", { name: "second.hcl" })).toBeVisible();

  await page.getByRole("button", { name: MAIN }).click();
  await page.locator(".monaco-editor").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n# tail", { delay: 0 });

  // Straight back out to the other file, well inside the debounce window.
  await page.getByRole("button", { name: "second.hcl" }).click();
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await page.getByRole("button", { name: MAIN }).click();

  // Coming back has to show the edit: the write landed on the way out, so the
  // reload of main.hcl finds it. Left pending until the timer fires, the read
  // would find the file as it was before the burst — and the editor would
  // show that instead.
  await expect(page.locator(".monaco-editor")).toContainText("# tail");
  await expect.poll(() => lastPersisted(page, MAIN)).toContain("# tail");
});

test("a reload right after typing keeps the edit", async ({ page }) => {
  await instrumentVfsWrites(page);
  const id = await createNewProject(page, "E2E debounce reload");
  await page.goto(`/projects/${id}/code`);
  await expect(page.locator(".monaco-editor")).toBeVisible();

  await page.locator(".monaco-editor").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n# reloaded", { delay: 0 });

  // Reload inside the debounce window, before the timer could ever fire: the
  // tail is flushed on the way out of the document, because nothing else is
  // left to run it — a fresh document starts with an empty timer and an empty
  // editor.
  await page.reload();
  await expect(page.locator(".monaco-editor")).toBeVisible();
  await expect(page.locator(".monaco-editor")).toContainText("# reloaded");
});

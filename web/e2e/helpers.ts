import { expect, type Locator, type Page } from "@playwright/test";

export async function skipTourIfPresent(page: Page): Promise<void> {
  const tourDialog = page.locator(".tour-root").getByRole("dialog");
  if (await tourDialog.isVisible()) {
    await tourDialog.getByRole("button", { name: "Skip" }).click();
    await expect(tourDialog).toBeHidden();
  }
}

// The app asks for names and confirmations in its own dialog (DialogHost),
// not the browser's prompt()/confirm(). `answerAppDialog` answers the open
// one: a string fills the field and confirms, `undefined` just confirms, and
// `null` cancels (Escape).
export function appDialog(page: Page): Locator {
  return page.getByTestId("app-dialog");
}

export async function answerAppDialog(
  page: Page,
  answer?: string | null,
): Promise<void> {
  const dialog = appDialog(page);
  await expect(dialog).toBeVisible();
  if (answer === null) {
    await page.keyboard.press("Escape");
  } else {
    if (answer !== undefined) {
      await dialog.getByTestId("app-dialog-input").fill(answer);
    }
    await dialog.getByTestId("app-dialog-confirm").click();
  }
  await expect(dialog).toBeHidden();
}

// Answers app dialogs whenever one shows up before a later action or
// assertion (Playwright's locator handler): the stand-in for
// `page.on("dialog", ...)`. `times: 1` answers only the next one.
export async function onAppDialog(
  page: Page,
  answer?: string | null,
  options: { times?: number } = {},
): Promise<void> {
  await page.addLocatorHandler(
    appDialog(page),
    async (dialog) => {
      if (answer === null) {
        await page.keyboard.press("Escape");
        return;
      }
      const input = dialog.getByTestId("app-dialog-input");
      if (answer !== undefined && (await input.count()) > 0) {
        await input.fill(answer);
      }
      await dialog.getByTestId("app-dialog-confirm").click();
    },
    options.times !== undefined ? { times: options.times } : {},
  );
}

export async function offAppDialog(page: Page): Promise<void> {
  await page.removeLocatorHandler(appDialog(page));
}

/** The id of the project the page shows: `<namespace>/<slug>` from its URL. */
export function projectIdFromUrl(page: Page): string {
  const [namespace, slug] = new URL(page.url()).pathname.split("/").slice(2, 4);
  if (!namespace || !slug) throw new Error("project id missing from URL");
  return `${namespace}/${slug}`;
}

async function finishProjectCreation(
  page: Page,
  projectName: string,
): Promise<string> {
  // The first project's tour mounts after the URL changes. Leaving too soon
  // can let it redirect the next page back to Overview.
  const firstProject = (await storedProjectIds(page)).length === 0;
  await answerAppDialog(page, projectName);
  await expect(page).toHaveURL(/\/projects\/.+\/(code|overview)/);
  if (firstProject) {
    const tour = page.locator(".tour-root").getByRole("dialog");
    await tour.getByRole("button", { name: "Skip" }).click();
    await expect(tour).toBeHidden();
  }
  return projectIdFromUrl(page);
}

export async function createNewProject(
  page: Page,
  projectName: string,
): Promise<string> {
  await page.goto("/");
  const create = page.getByRole("button", { name: "New project" }).first();
  await expect(create).toBeVisible();
  await create.click();
  return finishProjectCreation(page, projectName);
}

export async function openNewDiagram(
  page: Page,
  projectName: string,
): Promise<Locator> {
  const id = await createNewProject(page, projectName);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  // The canvas can mount before the initial layout replaces its contents.
  // View filters appear only once the selected layout has loaded.
  await expect(page.getByTestId("view-filters")).toBeVisible();
  const canvas = page.getByTestId("diagram-canvas");
  await expect(canvas).toBeVisible();
  return canvas;
}

export async function createFromExample(
  page: Page,
  exampleName: RegExp | string,
  projectName: string,
): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: "Learn by example" }).click();
  await page.getByRole("button", { name: exampleName }).click();
  return finishProjectCreation(page, projectName);
}

// The whole tour card must sit inside the viewport on every stop —
// `toBeVisible` alone passes for a card floating half off-screen. Asserts
// full containment (not just intersection) against the live viewport size,
// with a 1px rounding tolerance for sub-pixel placement math.
//
// Polls rather than sampling once: the tour positions its card after the
// target mounts, so a box read right after the heading appears can still be
// the pre-placement position (y = -720 on the first stop). A card that stays
// off-screen still fails once the poll times out.
export async function expectInViewport(target: Locator): Promise<void> {
  const viewport = target.page().viewportSize();
  if (!viewport) throw new Error("page has no viewport size");
  await expect
    .poll(async () => {
      const box = await target.boundingBox();
      if (!box) return null;
      return {
        left: box.x >= -1,
        top: box.y >= -1,
        right: box.x + box.width <= viewport.width + 1,
        bottom: box.y + box.height <= viewport.height + 1,
      };
    })
    .toEqual({ left: true, top: true, right: true, bottom: true });
}

/** One entry of a project tree as the server lists it (no content: a directory). */
interface StoredEntry {
  path: string;
  content?: string;
}

/** The ids of every project the server lists. */
async function storedProjectIds(page: Page): Promise<string[]> {
  const response = await page.request.get("/api/projects");
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { projects: { id: string }[] };
  return body.projects.map((project) => project.id);
}

/** One project's tree on the server. */
async function storedTree(page: Page, id: string): Promise<StoredEntry[]> {
  const response = await page.request.get(`/api/projects/${id}/files`);
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { files: StoredEntry[] }).files;
}

/** Every file on the server, keyed by its project-relative path. */
export async function storedFiles(page: Page): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const id of await storedProjectIds(page)) {
    for (const entry of await storedTree(page, id)) {
      if (entry.content !== undefined) files[entry.path] = entry.content;
    }
  }
  return files;
}

/**
 * The headers the page's own tab sends (its tab id, display name and the
 * CSRF header every change carries). With the page's session cookie, which
 * `page.request` shares, a request with them acts as the page itself — the
 * holder of the lock it took.
 */
async function pageIdentity(page: Page): Promise<Record<string, string>> {
  const { tab, name } = await page.evaluate(() => {
    try {
      return {
        tab: window.sessionStorage.getItem("rhizome-tab"),
        name: window.localStorage.getItem("rhizome-username"),
      };
    } catch {
      return { tab: null, name: null };
    }
  });
  return {
    "x-rhizome-tab": tab ?? "e2e",
    "x-rhizome-name": encodeURIComponent(name ?? "e2e"),
    // The server refuses changes without it (cross-site request guard).
    "x-rhizome-csrf": "1",
  };
}

/**
 * Waits until the server holds a file set that satisfies `predicate`. The app
 * saves asynchronously, and a `page.goto` right after an edit reloads the page
 * and can overtake that save, so specs that navigate after a create wait for
 * the write to land first.
 */
export async function waitForStored(
  page: Page,
  predicate: (files: Record<string, string>) => boolean,
  message = "the server should hold the saved edit",
): Promise<void> {
  await expect
    .poll(async () => predicate(await storedFiles(page)), {
      message,
      timeout: 10_000,
    })
    .toBe(true);
}

/**
 * Rewrites one project's files on the server, as the page's own tab (which
 * holds its lock), before the page reloads them. `projectId` null picks the
 * only project. `edit` gets path -> content (null for a directory).
 */
export async function editProjectFiles(
  page: Page,
  projectId: string | null,
  edit: (files: Map<string, string | null>) => void,
): Promise<void> {
  const id = projectId ?? (await storedProjectIds(page))[0];
  if (id === undefined) throw new Error("no project on the server");
  const files = new Map<string, string | null>();
  for (const entry of await storedTree(page, id)) {
    files.set(entry.path, entry.content ?? null);
  }
  edit(files);
  const response = await page.request.put(`/api/projects/${id}/files`, {
    headers: await pageIdentity(page),
    data: {
      files: [...files].map(([path, content]) =>
        content === null ? { path } : { path, content },
      ),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

/** Adds (or overwrites) the file `path` in project `projectId`. */
export async function seedFile(
  page: Page,
  projectId: string,
  path: string,
  content: string,
): Promise<void> {
  await editProjectFiles(page, projectId, (files) => {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (!files.has(dir)) files.set(dir, null);
    }
    files.set(path, content);
  });
}

export function viewFile(files: Record<string, string>): string {
  const entry = Object.entries(files).find(([path]) =>
    path.startsWith("views/"),
  );
  if (!entry) throw new Error(`no views file, have: ${Object.keys(files)}`);
  return entry[1]!;
}

/** Replaces the content of the project's top-level model file before the page loads. */
export async function replaceModel(page: Page, content: string): Promise<void> {
  await editProjectFiles(page, null, (files) => {
    if (!files.has("main.hcl")) throw new Error("no top-level model file");
    files.set("main.hcl", content);
  });
}

/**
 * Answers the "New connection" dialog that opens after a connection is drawn:
 * names the connection and creates it with the prefilled ports. Returns once
 * the dialog is gone.
 */
export async function confirmNewConnection(
  page: Page,
  name: string,
): Promise<void> {
  const dialog = page.getByTestId("new-connection-modal");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("new-connection-name").fill(name);
  await dialog.getByTestId("new-connection-create").click();
  await expect(dialog).toBeHidden();
}

/** Adds `views/<name>` to project `projectId`, before the page loads it. */
export async function seedView(
  page: Page,
  projectId: string,
  name: string,
  content: string,
): Promise<void> {
  await seedFile(page, projectId, `views/${name}`, content);
}

/**
 * Opens the Modeling view of project `id` (from `createNewProject`) whose
 * model already holds the given instances and connections, every instance
 * placed. A faster stand-in for creating components and drag-connecting them
 * through the UI, for specs about what happens to existing connections. Each
 * connection runs from `<from>/out` to `<to>/in`.
 */
export async function openSeededConnections(
  page: Page,
  id: string,
  instances: string[],
  connections: { name: string; from: string; to: string }[],
): Promise<void> {
  const model = [
    'component "box" {',
    "  leaf = true",
    '  port "out" {}',
    '  port "in" {}',
    "}",
    "",
    'system "home" {',
    ...instances.map((name) => `  instance "${name}" { source = "box" }`),
    ...connections.flatMap((c) => [
      "",
      `  connection "${c.name}" {`,
      `    from = "${c.from}/out"`,
      `    to   = "${c.to}/in"`,
      "  }",
    ]),
    "}",
    "",
  ].join("\n");
  await replaceModel(page, model);
  await seedView(page, id, "main.hcl", 'view "main" {\n  system = "home"\n}\n');
  await page.goto(`/projects/${id}/modeling/main.hcl`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  const tree = page.getByTestId("modeling-pane-right");
  for (const name of instances) {
    await tree
      .locator("li")
      .filter({ has: page.getByRole("button", { name, exact: true }) })
      .last()
      .getByRole("checkbox")
      .first()
      .check();
  }
  // Spread the nodes so edges and their labels do not sit on top of them.
  for (const [i, name] of instances.entries()) {
    await tree.getByRole("button", { name, exact: true }).click();
    const key = i % 2 === 0 ? "ArrowLeft" : "ArrowRight";
    for (let n = 0; n < 12; n++) await page.keyboard.press(key);
  }
}

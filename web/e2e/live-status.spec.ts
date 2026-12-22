import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { WebSocketRoute } from "@playwright/test";
import { expect, test } from "./fixtures";

// The bottom bar shows whether the live connection is up, and its details
// popup can reconnect it at once.
test.use({ serverMode: "folder" });

test("the bar shows a dropped connection and reconnects it", async ({
  page,
  dataDir,
}) => {
  await mkdir(join(dataDir, "drone"), { recursive: true });
  await writeFile(join(dataDir, "drone", "main.hcl"), 'system "quad" {}\n');

  // Every live socket goes through here, so the test can drop it and keep
  // the server out of reach.
  let reachable = true;
  let current: WebSocketRoute | null = null;
  await page.routeWebSocket("**/api/live", (socket) => {
    if (!reachable) {
      void socket.close({ code: 1011 });
      return;
    }
    socket.connectToServer();
    current = socket;
  });
  const drop = async () => {
    reachable = false;
    await current?.close({ code: 1006 });
  };

  await page.goto("/projects/local/drone/code");
  const bar = page.getByTestId("diagnostics-status-bar");
  const cell = bar.getByTestId("net-activity");
  const live = bar.getByRole("button", { name: "Connection: Live" });
  await expect(live).toBeVisible();
  await expect(cell).toHaveText(/Project Saved/);

  // The details name the state and what the tab follows.
  await live.click();
  const details = bar.getByTestId("net-status-details");
  await expect(details).toBeVisible();
  await expect(details).toContainText("Live updates: Live");
  await expect(details).toContainText("local/drone");
  await page.keyboard.press("Escape");
  await page.locator("body").click({ position: { x: 5, y: 5 } });

  // Dropped: visible at a glance, and back once the server answers again.
  await drop();
  await expect(cell).toHaveAttribute("data-state", "reconnecting");
  await expect(cell).toHaveText(/Reconnecting/);
  reachable = true;
  await expect(cell).toHaveText(/Project Saved/, { timeout: 10_000 });

  // Dropped again for longer, the retries back off; "Reconnect now" does
  // not wait for the next one.
  await drop();
  const trigger = bar.getByRole("button", {
    name: "Connection: Reconnecting…",
  });
  await trigger.click();
  await expect(details.getByTestId("net-status-attempt")).toHaveText(/^3,/, {
    timeout: 10_000,
  });
  reachable = true;
  await details.getByRole("button", { name: "Reconnect now" }).click();
  // The next scheduled try is at least 2 s away by now.
  await expect(cell).toHaveText(/Project Saved/, { timeout: 1_500 });
  await expect(details).toContainText("Live updates: Live");
});

test("the bar does not say saved while an edit is not", async ({
  page,
  dataDir,
}) => {
  await mkdir(join(dataDir, "drone"), { recursive: true });
  await writeFile(join(dataDir, "drone", "main.hcl"), 'system "quad" {}\n');
  // With more than one file, a save sends only what changed.
  for (const name of ["a.md", "b.md", "c.md"])
    await writeFile(join(dataDir, "drone", name), name);
  await page.goto("/projects/local/drone/code");
  const bar = page.getByTestId("diagnostics-status-bar");
  const cell = bar.getByTestId("net-activity");
  const live = bar.getByRole("button", { name: "Connection: Live" });
  await expect(live).toBeVisible();
  await expect(cell).toHaveText(/Project Saved/);

  // What happens to the next save: held until `release`, then `end`.
  let release: (() => void) | null = null;
  const letGo = async () => {
    await expect.poll(() => release !== null).toBe(true);
    release?.();
    release = null;
  };
  let end: "answer" | "error" | "offline" = "answer";
  await page.route("**/api/projects/local/drone/files", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await new Promise<void>((resolve) => (release = resolve));
    if (end === "answer") await route.continue();
    else if (end === "error") await route.fulfill({ status: 500, body: "{}" });
    else await route.abort();
  });
  const editor = page.locator(".monaco-editor .view-lines");
  const type = async (text: string) => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(text);
    await expect.poll(() => release !== null).toBe(true);
  };

  await type("# one");
  await expect(cell).toHaveText(/Saving…|Uploading…/);
  await expect(cell).toHaveText("Uploading…");
  await letGo();
  await expect(cell).toHaveText(/Project Saved/);

  for (const [how, answer] of [
    ["error", "500"],
    ["offline", "no answer"],
  ] as const) {
    end = how;
    await type(`# ${how}`);
    await letGo();
    await expect(cell).toHaveText("Not saved");
    await live.click();
    const details = bar.getByTestId("net-status-details");
    await expect(details.getByTestId("net-status-unsaved")).toBeVisible();
    await expect(details.getByTestId("net-status-failure")).toContainText(
      `Uploading (${answer})`,
    );
    // The next edit takes it along.
    end = "answer";
    await type("# again");
    await letGo();
    await expect(cell).toHaveText(/Project Saved/);
  }
  await expect
    .poll(() => readFile(join(dataDir, "drone", "main.hcl"), "utf8"))
    .toContain("# offline# again");
});

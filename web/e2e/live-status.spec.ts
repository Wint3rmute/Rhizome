import { mkdir, writeFile } from "node:fs/promises";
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

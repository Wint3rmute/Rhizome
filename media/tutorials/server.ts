// Every tutorial gets its own `rhizome web` (the shipped binary, RHIZOME_BIN)
// over a fresh data dir, so it always starts from an empty app. Mirrors the
// web e2e fixture (web/e2e/fixtures.ts).
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base } from "@playwright/test";

export { expect, type Locator, type Page } from "@playwright/test";

const BIN = process.env.RHIZOME_BIN;
let started = 0;

async function waitHealthy(url: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${url}/healthz`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`rhizome web did not come up at ${url}`);
}

export const test = base.extend({
  // Playwright requires the destructuring pattern, even when empty.
  // eslint-disable-next-line no-empty-pattern
  baseURL: async ({}, use, testInfo) => {
    if (!BIN) {
      throw new Error("RHIZOME_BIN is unset: run via `just video-frames`");
    }
    // A port range of its own, clear of the e2e suite's (20000+).
    const port = 30_000 + testInfo.parallelIndex * 100 + (started++ % 100);
    const url = `http://127.0.0.1:${port}`;
    const dataDir = await mkdtemp(join(tmpdir(), "rhizome-tutorial-"));
    const server = spawn(
      BIN,
      [
        "web",
        "--addr",
        `127.0.0.1:${port}`,
        "--metrics-addr",
        "127.0.0.1:0",
        "--data-dir",
        dataDir,
      ],
      { stdio: "ignore" },
    );
    try {
      await waitHealthy(url);
      await use(url);
    } finally {
      server.kill();
      await rm(dataDir, { recursive: true, force: true });
    }
  },
  // The binary forwards `/api/sentry` to the production Sentry project.
  context: async ({ context }, use) => {
    await context.route("**/api/sentry*", (route) =>
      route.fulfill({ status: 200, body: "{}" }),
    );
    await use(context);
  },
});

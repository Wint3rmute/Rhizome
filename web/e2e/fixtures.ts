// Every test gets its own `rhizome web` (the shipped binary, RHIZOME_BIN)
// over a fresh data dir, so tests never see each other's projects. It runs
// in database mode, the default; a spec that needs folder mode says
// `test.use({ serverMode: "folder" })` and can write to `dataDir` directly.
// `serverLog` is everything the server printed so far (the first-admin setup
// link, for one), and `rhizome` runs another command of the same binary,
// such as `rhizome users`, over the test's data dir.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base } from "@playwright/test";

export {
  expect,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";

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

export const test = base.extend<{
  serverMode: "database" | "folder";
  welcomeBanner: string;
  dataDir: string;
  serverLog: { text: string };
  rhizome: (...args: string[]) => Promise<string>;
}>({
  serverMode: ["database", { option: true }],
  welcomeBanner: ["", { option: true }],
  // eslint-disable-next-line no-empty-pattern
  serverLog: async ({}, use) => {
    await use({ text: "" });
  },
  rhizome: async ({ dataDir }, use) => {
    if (!BIN)
      throw new Error("RHIZOME_BIN is unset: run e2e via `just test-e2e`");
    const bin = BIN;
    await use(async (...args) => {
      const { stdout } = await promisify(execFile)(bin, args, {
        env: { ...process.env, RHIZOME_DATA_DIR: dataDir },
      });
      return stdout;
    });
  },
  // Playwright requires the destructuring pattern, even when empty.
  // eslint-disable-next-line no-empty-pattern
  dataDir: async ({}, use) => {
    const dataDir = await mkdtemp(join(tmpdir(), "rhizome-e2e-"));
    try {
      await use(dataDir);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  },
  baseURL: async (
    { serverMode, dataDir, serverLog, welcomeBanner },
    use,
    testInfo,
  ) => {
    if (!BIN)
      throw new Error("RHIZOME_BIN is unset: run e2e via `just test-e2e`");
    const port = 20_000 + testInfo.parallelIndex * 500 + (started++ % 500);
    const url = `http://127.0.0.1:${port}`;
    const storage =
      serverMode === "folder" ? ["--folder", dataDir] : ["--data-dir", dataDir];
    const server = spawn(
      BIN,
      [
        "web",
        "--addr",
        `127.0.0.1:${port}`,
        "--metrics-addr",
        "127.0.0.1:0",
        ...storage,
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, RHIZOME_WELCOME_BANNER: welcomeBanner },
      },
    );
    const collect = (chunk: Buffer) => {
      serverLog.text += chunk.toString();
    };
    server.stdout.on("data", collect);
    server.stderr.on("data", collect);
    try {
      await waitHealthy(url);
      await use(url);
    } finally {
      server.kill();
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

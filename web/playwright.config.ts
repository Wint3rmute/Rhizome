import { defineConfig } from "@playwright/test";

// Runs against a production build (`npm run build:e2e`): ~3x faster than `vite dev`.
const PORT = 5199;

export default defineConfig({
  testDir: "./e2e",
  retries: process.env.CI ? 1 : 0,
  // One per vCPU of the GitHub runner.
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "on-first-retry",
    // Diagram transitions honor this and cut. Without it, an undo assertion
    // can read a node that is still fading out.
    reducedMotion: "reduce",
  },
  webServer: {
    command: `npm run build:e2e && node e2e/serve.ts build-e2e ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
  },
});

import { defineConfig } from "@playwright/test";

// End-to-end config: real Chromium (provided by the flake via
// PLAYWRIGHT_BROWSERS_PATH, version-matched to the `playwright` npm
// package). Traces on first retry give the step-by-step visibility
// (screenshots, DOM, console) that motivated this.
//
// The app under test is a production build (`npm run build:e2e`, written to
// `build-e2e/`) served by the static server in e2e/serve.ts, not `vite dev`:
// dev serves hundreds of unbundled modules per page load, ~0.9s per
// navigation against ~0.25s for the bundle, and the suite navigates a few
// hundred times. Measured on a 4-core machine: 7.7 min on dev vs 3.4 min on
// the build (2 workers). The build takes ~15s.
//
// Outside CI an already-running server on the port is reused, so pointing
// the suite at a `vite dev --port 5199` you started yourself still works.
const PORT = 5199;

export default defineConfig({
  testDir: "./e2e",
  retries: process.env.CI ? 1 : 0,
  // GitHub's public-repo runners have 4 vCPUs; Playwright's default is half
  // the cores. The suite waits on the browser more than it computes, so one
  // worker per core is faster (3.4 -> 2.4 min); 6 workers was no faster.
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
    // Includes the build.
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
  },
});

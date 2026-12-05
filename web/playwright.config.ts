import { defineConfig } from "@playwright/test";

// Runs against the shipped `rhizome web` binary (RHIZOME_BIN): e2e/fixtures.ts
// starts one per test over a fresh data dir.
export default defineConfig({
  testDir: "./e2e",
  retries: process.env.CI ? 1 : 0,
  // One per vCPU of the GitHub runner.
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",
  use: {
    trace: "on-first-retry",
    // Diagram transitions honor this and cut. Without it, an undo assertion
    // can read a node that is still fading out.
    reducedMotion: "reduce",
  },
});

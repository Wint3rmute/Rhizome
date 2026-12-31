import { defineConfig } from "@playwright/test";

// Video tutorials (tutorials/): each `*.tutorial.ts` drives the shipped
// `rhizome web` binary (RHIZOME_BIN, fresh data dir per tutorial, see
// tutorials/server.ts) and records a capture bundle for the Remotion
// `Tutorial` composition. The pre/post screenshot of every step is compared
// against its baseline in videos/<slug>/; the session video is never
// compared.
// Run via `just video-frames` / `just video-frames-accept` / `just video-renders`.

// Same pinned fonts as VRT, so the screenshots match across machines.
const fontconfig = process.env.RHIZOME_VRT_FONTCONFIG_FILE;
if (!fontconfig) {
  throw new Error(
    "RHIZOME_VRT_FONTCONFIG_FILE is unset: run via `just video-frames` " +
      "(Nix) so screenshots use the pinned fonts.",
  );
}

export default defineConfig({
  testDir: "./tutorials",
  testMatch: ["*.tutorial.ts", "*.frames.ts"],
  outputDir: "./test-results/tutorials",
  snapshotPathTemplate: "./videos/{arg}{ext}",
  retries: 0,
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI
    ? [["html", { open: "never", outputFolder: "tutorials-report" }], ["list"]]
    : "list",
  expect: {
    toMatchSnapshot: {
      // Rendering is pinned (fonts, rasteriser flags below), but motion is on
      // and a frame can land a hair before an eased value fully settles.
      threshold: 0.02,
      maxDiffPixelRatio: 0.001,
    },
  },
  use: {
    // No trace screenshots: they run their own (800px) screencast, which
    // would take precedence over the tutorial's 1080p one.
    trace: { mode: "retain-on-failure", screenshots: false },
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    colorScheme: "light",
    // Unlike e2e, motion stays on: transitions are what the video shows.
    reducedMotion: "no-preference",
    launchOptions: {
      env: { ...process.env, FONTCONFIG_FILE: fontconfig },
      // The VRT rasteriser flags (see web/playwright.vrt.config.ts).
      args: [
        "--disable-gpu",
        "--disable-gpu-compositing",
        "--use-gl=swiftshader",
        "--force-color-profile=srgb",
        "--font-render-hinting=none",
        "--disable-font-subpixel-positioning",
        "--disable-lcd-text",
        "--disable-partial-raster",
        "--disable-skia-runtime-opts",
      ],
    },
  },
});

import { defineConfig } from "@playwright/test";

// Visual regression tests: focused story captures and full-frame compositions,
// compared against committed baselines in vrt/__screenshots__/.
// Deliberately separate from playwright.config.ts so `just test` (and CI)
// are unaffected — run via `just vrt` / `just vrt-accept`.
const PORT = 6199;

// Host fonts differ between machines (e.g. local vs CI runner), which shows
// up as anti-aliasing diffs on every text glyph. The Nix dev shell exports
// a fontconfig file listing only a pinned font set; the browser uses it.
const fontconfig = process.env.RHIZOME_VRT_FONTCONFIG_FILE;
if (!fontconfig) {
  throw new Error(
    "RHIZOME_VRT_FONTCONFIG_FILE is unset: run VRT via `just vrt` (Nix dev " +
      "shell) so screenshots use the pinned fonts.",
  );
}

export default defineConfig({
  testDir: "./vrt",
  outputDir: "./test-results/vrt",
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  retries: 0,
  fullyParallel: true,
  // CI runners have 4 cores; Playwright's default is half of them.
  workers: process.env.CI ? 4 : undefined,
  reporter: [
    ["list"],
    ["./vrt/galleryReporter.ts", { outputDir: "vrt-report" }],
  ],
  expect: {
    toHaveScreenshot: {
      animations: "disabled",
      // Playwright's default per-pixel colour tolerance (0.2) ignores subtle
      // but real changes, e.g. a card background shifting grey -> navy.
      // Rendering here is deterministic, so compare near-exactly.
      threshold: 0.02,
      // Chrome occasionally rasterizes a glyph or stroke one of two ways, a
      // sub-pixel apart, with identical DOM and fonts (load timing decides),
      // leaving a pixel or two past the threshold. Tolerate that globally; a
      // real change moves far more pixels. A story that needs more sets its
      // own `maxDiffPixels` in vrt/storyCaptures.ts.
      maxDiffPixels: 2,
      caret: "hide",
      scale: "css",
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    colorScheme: "dark",
    reducedMotion: "reduce",
    launchOptions: {
      env: { ...process.env, FONTCONFIG_FILE: fontconfig },
      // Deterministic rasterisation: no GPU compositing (backdrop-blur
      // varied run to run), fixed colour profile, and no machine-dependent
      // glyph hinting / subpixel positioning / LCD antialiasing.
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
  webServer: [
    {
      command: `node vrt/serve.ts storybook-static ${PORT}`,
      url: `http://127.0.0.1:${PORT}/iframe.html`,
      reuseExistingServer: true,
    },
    // Live app for landing-background screenshots (vrt/backgrounds.spec.ts).
    // Playwright starts both servers; stories.spec.ts keeps using baseURL
    // (storybook), backgrounds.spec.ts talks to APP_URL below explicitly.
    // A browser-only production build (no server, so no lock or slug names
    // in the captures), loading far faster than `vite dev`.
    {
      command: "npm run build:vrt && node vrt/serve.ts build-vrt 5199 404.html",
      url: "http://127.0.0.1:5199",
      reuseExistingServer: true,
      timeout: 120000,
    },
  ],
});

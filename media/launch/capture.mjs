// Films the diagram canvas of the launch video, one PNG per frame, into
// remotion/public/launch/. It runs the app's own canvas and drawing engine
// (launch/stage/) in a browser whose clock it steps, so every frame is exact.
// Needs the WASM package (`just wasm`) and web/'s dependencies.

import { saveCamera } from "./camera.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../..", import.meta.url));
const stageDir = path.join(root, "media/launch/stage");
const out = path.join(root, "media/remotion/public/launch/overview");
const webRequire = createRequire(path.join(root, "web/package.json"));
const load = async (name) => import(webRequire.resolve(name));

// web/'s Playwright, which matches the pinned browsers.
const { chromium } = webRequire("@playwright/test");
const { createServer } = await load("vite");
const { svelte } = await load("@sveltejs/vite-plugin-svelte");
const tailwind = (await load("@tailwindcss/vite")).default;

// Files outside web/ import the packages that web/ has installed.
const fromWeb = {
  name: "launch:resolve-from-web",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!importer?.startsWith(stageDir) || /^[./\0]|^virtual:/.test(source))
      return null;
    return this.resolve(source, path.join(root, "web/src/app.css"), {
      ...options,
      skipSelf: true,
    });
  },
};

const server = await createServer({
  configFile: false,
  root: stageDir,
  logLevel: "error",
  plugins: [fromWeb, tailwind(), svelte({ configFile: false })],
  resolve: { dedupe: ["svelte"] },
  optimizeDeps: { exclude: ["rhizome"] },
  server: { host: "127.0.0.1", port: 0, fs: { allow: [root] } },
});
await server.listen();

const snapshots = process.env.LAUNCH_SNAPSHOTS;
const browser = await chromium.launch({
  args: JSON.parse(process.env.LAUNCH_BROWSER_ARGS ?? "[]"),
});
try {
  const { CANVAS, FPS, DRONE_STILL, REVEAL_START, OVERVIEW, framesOf } =
    await server.ssrLoadModule(
      path.join(root, "media/remotion/src/launch/script.ts"),
    );
  const open = async (options) => {
    const page = await browser.newPage(options);
    page.on("pageerror", (error) => {
      console.error(error);
      process.exitCode = 1;
    });
    return page;
  };
  const ready = async (page, query) => {
    await page.goto(server.resolvedUrls.local[0] + query);
    await page.waitForFunction(() => window.launchReady, null, {
      timeout: 120_000,
    });
    await page.evaluate(() => document.fonts.ready);
  };

  const page = await open({
    viewport: CANVAS,
    deviceScaleFactor: process.argv.includes("--draft") ? 0.6 : 1,
  });
  // The app's own "diagram transition duration" setting.
  await page.addInitScript(() => {
    localStorage.setItem("RHIZOME_TRANSITION_MS", "1500");
  });
  await page.clock.install({ time: 0 });
  await ready(page, "");
  await page.clock.pauseAt(60_000);

  if (snapshots) {
    // Both captions meet on the same cloud. Changing the diagram target
    // must not move the grid underneath it.
    const viewBoxAt = async (frame) => {
      await page.evaluate((n) => window.launchFrame(n), frame);
      await page.clock.runFor(Math.round(1000 / FPS));
      return page.locator("svg.diagram-stage").getAttribute("viewBox");
    };
    // The drone returns to the cloud before its caption ends.
    let end = 0;
    for (const { show, seconds } of OVERVIEW) {
      const start = end;
      end += framesOf(seconds);
      const name =
        show === "derive"
          ? "01-drone-diagram.png"
          : show === "perspectives"
            ? "02-flight-controller.png"
            : null;
      if (!name) continue;
      if (show === "perspectives") {
        const before = await viewBoxAt(start - 1);
        assert.ok(before, "diagram stage has no viewBox");
        assert.equal(
          await viewBoxAt(start),
          before,
          "grid jumped between captions",
        );
      }
      await page.evaluate(
        (n) => window.launchFrame(n),
        show === "derive" ? start + DRONE_STILL : end - 1,
      );
      await page.clock.runFor(2000);
      await page.screenshot({ path: path.join(snapshots, name) });
    }
  } else {
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });

    for (let frame = 0; frame < REVEAL_START; frame++) {
      await page.evaluate((n) => window.launchFrame(n), frame);
      await page.clock.runFor(
        Math.round(((frame + 1) * 1000) / FPS) -
          Math.round((frame * 1000) / FPS),
      );
      await page.screenshot({
        path: path.join(out, `${String(frame).padStart(5, "0")}.png`),
      });
    }

    await saveCamera(page.locator("svg.diagram-stage"), out);
    console.log(`filmed ${REVEAL_START} frames into ${out}`);
  }
  // The app's diagnostics panel, sharp enough to be shown large.
  const card = await open({ deviceScaleFactor: 3 });
  await ready(card, "?card");
  await card.locator("#card").screenshot({
    path: snapshots
      ? path.join(snapshots, "03-verification-error.png")
      : path.join(out, "../diagnostics.png"),
  });
} finally {
  await browser.close();
  await server.close();
}

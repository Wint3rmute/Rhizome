// Films the diagram canvas of the launch video, one PNG per frame, into
// remotion/public/launch/. It runs the app's own canvas and drawing engine
// (launch/stage/) in a browser whose clock it steps, so every frame is exact.
// Needs the WASM package (`just wasm`) and the web and media dependencies.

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
    if (
      !importer?.startsWith(stageDir) ||
      /^[./\0]|^virtual:|^@remotion\//.test(source)
    )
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
    const seek = async (frame) => {
      await page.evaluate((n) => window.launchFrame(n), frame);
      await page.clock.runFor(Math.round(1000 / FPS));
    };
    // The grid must stay put when the cloud changes diagram targets.
    const viewBoxAt = async (frame) => {
      await seek(frame);
      return page.locator("svg.diagram-stage").getAttribute("viewBox");
    };
    // Sample both directions while the guides are bending into their routes.
    // A crossfade would paint a straight and a routed stroke for each link.
    const checkRoutes = async (frame, count) => {
      await seek(frame);
      const strokes = page.locator(
        '[data-testid="diagram-guide"] path, .diagram-edge-line:visible',
      );
      assert.equal(
        await strokes.count(),
        count,
        `connection count at frame ${frame}`,
      );
      const bending = await page
        .locator('[data-testid="diagram-guide"] path')
        .evaluateAll((paths) =>
          paths.some((path) => {
            const length = path.getTotalLength();
            const start = path.getPointAtLength(0);
            const end = path.getPointAtLength(length);
            return length > Math.hypot(end.x - start.x, end.y - start.y) + 1;
          }),
        );
      assert.ok(bending, `no bends at frame ${frame}`);
    };
    // Just before the routes settle all three label fades should be complete.
    const checkLabels = async (frame) => {
      await seek(frame);
      assert.equal(
        await page.locator(".diagram-edge-line:visible").count(),
        0,
        "fixed routes appeared over moving guides",
      );
      for (const selector of [
        '[data-testid="diagram-node-body"] > text',
        '[data-testid="diagram-port"]',
        '[data-testid="diagram-connection-label"]',
      ]) {
        const visible = await page
          .locator(selector)
          .evaluateAll(
            (labels) =>
              labels.length > 0 &&
              labels.every((label) => getComputedStyle(label).opacity === "1"),
          );
        assert.ok(visible, `${selector} still fading at frame ${frame}`);
      }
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
      if (show === "derive") {
        await checkRoutes(start + framesOf(2.1), 6);
        await checkLabels(start + framesOf(2.4));
        await checkRoutes(start + framesOf(4.33), 6);
      }
      if (show === "perspectives") {
        const before = await viewBoxAt(start - 1);
        assert.ok(before, "diagram stage has no viewBox");
        assert.equal(
          await viewBoxAt(start),
          before,
          "grid jumped between captions",
        );
        await checkRoutes(start + framesOf(1.75), 2);
        await checkLabels(start + framesOf(2));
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

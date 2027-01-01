// Films the app's screens for the launch video, one JPEG per frame, into
// remotion/public/launch/. It serves web/ without a backend, so the projects
// live in the browser, and steps the browser's clock so every frame is exact.
// `--draft` films at half the size. Needs the same as capture.mjs.
import { saveCamera } from "./camera.mjs";
import { createRequire } from "node:module";
import { mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../..", import.meta.url));
const web = path.join(root, "web");
const webRequire = createRequire(path.join(web, "package.json"));
const { chromium } = webRequire("@playwright/test");

process.env.VITE_RHIZOME_BACKEND = "none";
process.chdir(web);
const { createServer } = await import(webRequire.resolve("vite"));
const server = await createServer({
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
await server.listen();
const origin = server.resolvedUrls.local[0];

const script = await server.ssrLoadModule(
  path.join(root, "media/remotion/src/launch/script.ts"),
);
const { SCREEN, SHOTS, FPS, FLOW_STEP_SECONDS, framesOf } = script;
// Names of shots to film, or else all of them.
const only = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
const draft = process.argv.includes("--draft");

const press = (locator) => locator.evaluate((element) => element.click());

// Where each shot starts, and what happens on its frames (by parts of its
// length).
const shots = {
  modeling: {
    example: /Quadcopter Drone/,
    page: "modeling",
    async ready(page) {
      await press(
        page.getByRole("button", {
          name: "flight-controller.hcl",
          exact: true,
        }),
      );
      await page.waitForURL(/flight-controller\.hcl/);
    },
    actions: {
      0.33: (page) =>
        press(page.getByRole("button", { name: "drone.hcl", exact: true })),
      0.55: (page) =>
        press(page.getByRole("button", { name: "mission.hcl", exact: true })),
    },
  },
  connections: {
    example: /Homelab/,
    page: "connections/laptop-vpn",
    async ready() {},
    actions: Object.fromEntries(
      ["home-uplink", "laptop-wan", "vpn-network"].map((name, i) => [
        // 4.5 seconds in, then one every 2.3.
        (4.5 + i * 2.3) /
          SHOTS.find((shot) => shot.name === "connections").seconds,
        (page) => press(page.locator(`a[href$="/connections/${name}/"]`)),
      ]),
    ),
  },
  flows: {
    example: /Homelab/,
    page: "flows/private-service-access/play",
    async ready(page) {
      await press(page.getByRole("button", { name: "Hide Flows" }));
    },
    actions: Object.fromEntries(
      [1, 2, 3, 4, 5].map((step) => [
        (step * FLOW_STEP_SECONDS) /
          SHOTS.find((shot) => shot.name === "flows").seconds,
        (page) =>
          press(page.getByRole("button", { name: "Next", exact: true })),
      ]),
    ),
  },
};

const snapshots = process.env.LAUNCH_SNAPSHOTS;
const browser = await chromium.launch({
  args: JSON.parse(process.env.LAUNCH_BROWSER_ARGS ?? "[]"),
});
try {
  for (const shot of SHOTS) {
    if (only.length && !only.includes(shot.name)) continue;
    const { example, page: route, ready, actions } = shots[shot.name];
    const context = await browser.newContext({
      viewport: SCREEN,
      deviceScaleFactor: draft ? 0.6 : 1.2,
      colorScheme: "light",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript(() => {
      localStorage.setItem("RHIZOME_TRANSITION_MS", "1200");
    });
    await page.clock.install();
    await page.goto(origin);
    await page.getByRole("button", { name: "Learn by example" }).click();
    await page.getByRole("button", { name: example }).click();
    await page.keyboard.press("Enter");
    await page.waitForURL(/projects\//);
    // The first project opens the tour, which can send a later page back to
    // the Overview until it is closed.
    const tour = page.locator(".tour-root").getByRole("dialog");
    await tour.getByRole("button", { name: "Skip" }).click();
    await tour.waitFor({ state: "hidden" });
    const project = page.url().match(/^.*?\/projects\/[^/]+\/[^/]+/)[0];
    await page.goto(`${project}/${route}`);
    await page.waitForTimeout(5000);
    await ready(page);
    await page.waitForTimeout(3000);
    await page.clock.pauseAt(Date.now() + 60_000);
    await page.clock.runFor(2000);

    if (snapshots) {
      await page.evaluate(() => document.fonts.ready);
      const names = {
        modeling: "04-modeling.png",
        connections: "05-connections.png",
        flows: "06-flows.png",
      };
      await page.screenshot({
        path: path.join(snapshots, names[shot.name]),
        caret: "hide",
      });
      await context.close();
      continue;
    }

    const out = path.join(root, "media/remotion/public/launch", shot.name);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    if (shot.name === "modeling")
      await saveCamera(page.getByTestId("diagram-canvas"), out);
    const frames = framesOf(shot.seconds);
    const due = new Map(
      Object.entries(actions).map(([at, act]) => [
        Math.round(Number(at) * frames),
        act,
      ]),
    );
    for (let frame = 0; frame < frames; frame++) {
      await due.get(frame)?.(page);
      await page.clock.runFor(Math.round(1000 / FPS));
      await page.screenshot({
        path: path.join(out, `${String(frame).padStart(5, "0")}.jpg`),
        quality: draft ? 70 : 92,
      });
    }
    console.log(`filmed ${shot.name}: ${frames} frames`);
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}

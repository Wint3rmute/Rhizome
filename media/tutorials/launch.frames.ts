import { test, expect } from "@playwright/test";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

test("Launch application frames", async ({ launchOptions }, info) => {
  test.setTimeout(240_000);
  // Run each Vite server in its own process, as in launch-video. Keep
  // snapshots in Playwright's scratch directory, away from filmed assets.
  const capture = async (script: string, names: string[]) => {
    await promisify(execFile)(process.execPath, [`launch/${script}.mjs`], {
      env: {
        ...process.env,
        ...launchOptions.env,
        LAUNCH_SNAPSHOTS: info.outputPath(),
        LAUNCH_BROWSER_ARGS: JSON.stringify(launchOptions.args),
      },
    });
    for (const name of names) {
      const png = await readFile(info.outputPath(name));
      expect.soft(png).toMatchSnapshot(["launch", name]);
    }
  };

  await capture("capture", [
    "01-drone-diagram.png",
    "02-flight-controller.png",
    "03-verification-error.png",
  ]);
  await capture("screens", [
    "04-modeling.png",
    "05-connections.png",
    "06-flows.png",
  ]);
});

// social-shots.mjs — real screenshots of the running app, for the social image.
//
// Creates a project from the Quadcopter Drone example in the database-mode app
// at --url, opens an inventory entity and a diagram view and saves a 1920x1080
// PNG of each. The diagram shot includes a real pinned comment with its popup
// open. The shots feed the Remotion SocialReveal composition and the reveal
// video. Nothing is mocked: these are the app's own pixels.
//
// Run through `just media` (the `logo-social-shots` step): it starts a
// temporary server, creates a signed-in user and provides Chromium.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

// Playwright comes from web/, where it is already a dependency.
const require = createRequire(new URL('../../web/package.json', import.meta.url));
const { chromium } = require('playwright');

// [app route under the project (modeling/<view>.hcl or inventory/<label>),
// output name, color scheme]
// The social preview layers the light modeling view over a dark backdrop, so
// the back shot is the drone Inventory (flight-controller selected) captured
// in the dark theme for contrast while the front stays a light diagram.
export const SHOTS = [
  ['inventory/flight-controller', 'drone-inventory.png', 'dark'],
  ['modeling/quadcopter.hcl', 'drone-main.png', 'light'],
];

const VTX_COMMENT = 'Should we close the VTX link budget before PDR?';

async function commentOnVtx(page) {
  const vtx = page
    .locator('[data-testid="diagram-node"][data-node-id$="/vtx"]')
    .first();
  await vtx.waitFor();
  const outline = vtx.locator('[data-testid="diagram-node-box"]');
  await outline.waitFor();
  const box = await outline.boundingBox();
  if (!box) throw new Error('vtx has no box');
  // Keep the discussion clear of the node at its lower-right corner.
  await page.mouse.click(box.x + box.width * 0.88, box.y + box.height * 0.88, {
    button: 'right',
  });
  await page.getByRole('menuitem', { name: 'New comment' }).click();
  const form = page.getByTestId('thread-preview');
  await form.waitFor();
  await form.getByLabel('Comment').fill(VTX_COMMENT);
  await form.getByRole('button', { name: 'Comment', exact: true }).click();
  await form.getByText(VTX_COMMENT, { exact: true }).waitFor();
  await page.locator('[data-testid="thread-pin"][data-anchor="node"]').waitFor();
  await page.mouse.move(0, 0);
}

export async function captureShots({ url, outdir, signInPath }) {
  if (!signInPath) throw new Error('A one-time --sign-in-path is required.');
  fs.mkdirSync(outdir, { recursive: true });
  const browser = await chromium.launch();
  try {
    // reducedMotion cuts diagram transitions, so the frame is final when drawn.
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
    await page.goto(new URL(signInPath, url).href);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/projects$/);
    await page.getByRole('alert').filter({ hasText: /Signed in as / }).waitFor();
    await page.goto(url);
    await page.getByRole('button', { name: 'Learn by example' }).click();
    // The example list scrolls under the modal's footer, so click via the DOM.
    await page.getByRole('button', { name: /Quadcopter Drone/ }).dispatchEvent('click');
    const dialog = page.getByTestId('app-dialog');
    await dialog.getByTestId('app-dialog-input').fill('drone');
    await dialog.getByTestId('app-dialog-confirm').click();
    await page.waitForURL(/\/projects\/[^/]+\/[^/]+\/(code|overview)/);
    const tour = page.locator('.tour-root').getByRole('dialog');
    await tour.getByRole('button', { name: 'Skip' }).click();
    await tour.waitFor({ state: 'hidden' });
    const base = page.url().replace(/\/(code|overview).*$/, '');
    for (const [route, out, theme = 'light'] of SHOTS) {
      // Fresh profile = "auto" selection, so the resolved theme follows the
      // emulated media. Set it before navigation so first paint is already
      // in the right theme (no mid-life Monaco re-theme).
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${base}/${route}`);
      await page.getByText(/^Score \d/).waitFor();
      await page.waitForFunction(
        (t) => document.documentElement.dataset.theme === t,
        theme,
      );
      if (route.startsWith('inventory/')) {
        // The inspected entity rides in the URL, so selection is applied on
        // load — wait for the workspace and the flight-controller detail.
        await page.getByTestId('inventory-workspace').waitFor();
        await page.getByText('Main flight computer').waitFor();
      }
      if (route.startsWith('modeling/')) await commentOnVtx(page);
      await page.waitForTimeout(1500); // fit-to-view + font settle
      if (route.startsWith('modeling/')) {
        await page.getByTestId('thread-pin').waitFor();
        await page.getByTestId('thread-preview').waitFor();
      }
      await page.screenshot({ path: path.join(outdir, out) });
      console.log(`wrote ${path.join(outdir, out)}`);
    }
  } finally {
    await browser.close();
  }
}

const isCLI = typeof process !== 'undefined' && process.argv && import.meta.url === `file://${process.argv[1]}`;
if (isCLI) {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
  await captureShots({
    url: opt('url', 'http://localhost:5199'),
    outdir: opt('outdir', 'remotion/public'),
    signInPath: opt('sign-in-path', ''),
  });
}

// The tutorial director: a small step vocabulary over Playwright that records
// a capture bundle for the Remotion `Tutorial` composition
// (remotion/src/tutorial/). A tutorial script only says what to do and
// what to tell the viewer; timing, cursor motion, highlights and framing are
// the composition's job.
//
// For every step the director:
//   1. hovers the target (so its real hover state is filmed) and saves
//      `NN-pre.png` plus the target's bounding box,
//   2. performs the action, with human pacing,
//   3. waits for the app to settle (no running animations, a short quiet
//      period, capped),
//   4. saves `NN-post.png` plus the target's bounding box again.
// One screencast covers the whole session; each step records when its action
// started and when the app settled, so the composition can cut the clip.
//
// The bundle lands in remotion/public/tutorial-captures/<slug>/ (gitignored),
// where the composition reads it. The pre/post screenshots are also compared
// against baselines in videos/<slug>/ (the VRT part: `just video-frames-accept`
// re-baselines). Videos are never compared.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "./server";

/** Where capture bundles go: the Remotion public dir, rendered from there. */
export const CAPTURE_DIR = join(
  import.meta.dirname,
  "..",
  "remotion",
  "public",
  "tutorial-captures",
);

/** The tutorial frame: a 1080p video, captured 1:1. */
export const VIEWPORT = { width: 1920, height: 1080 } as const;

type Box = { x: number; y: number; width: number; height: number };

type StepKind = "click" | "type" | "show";

// Mirrored by remotion/src/tutorial/manifest.ts; bump `version` on any
// incompatible change.
type ManifestStep = {
  kind: StepKind;
  /** Narration shown as a subtitle while the step plays. */
  say: string;
  /** Text typed by a `type` step. */
  text?: string;
  pre: string;
  post: string;
  /** Target box before and after the action (CSS px), null when hidden. */
  preBox: Box | null;
  postBox: Box | null;
  /** Session-video timestamps (ms from its first frame). */
  actionStartMs: number;
  settledMs: number;
};

type Manifest = {
  version: 1;
  slug: string;
  title: string;
  viewport: typeof VIEWPORT;
  video: string;
  steps: ManifestStep[];
};

type StepOptions = {
  /** Answer for the name dialog the action opens (e.g. a project name). */
  prompt?: string;
};

/**
 * Settle: wait until no short animation (a transition, an enter/leave
 * fade) is running, after a minimum quiet period. Ambient loops (the
 * landing background) and long animations are ignored, and the wait is
 * capped so a busy page cannot stall the recording.
 */
async function settle(page: Page): Promise<void> {
  const deadline = Date.now() + 4_000;
  await page.waitForTimeout(300);
  // Ambient loops would make every screenshot differ: freeze them on their
  // first frame. They stay frozen, so the video and the stills agree.
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
      // Time-based only: scroll-driven animations follow the page.
      if (!Number.isFinite(end) && a.timeline instanceof DocumentTimeline) {
        a.pause();
        a.currentTime = 0;
      }
    }
  });
  await waitForShortAnimations(page, deadline);
  // Network-driven updates (saves, diagnostics) land within a frame or two.
  await page.waitForTimeout(400);
  // ...and they can start animations of their own (the completion ring
  // draws once the diagnostics arrive), so look again before the frame.
  await waitForShortAnimations(page, Date.now() + 2_000);
}

async function waitForShortAnimations(
  page: Page,
  deadline: number,
): Promise<void> {
  while (Date.now() < deadline) {
    const running = await page.evaluate(
      () =>
        document.getAnimations().filter((a) => {
          if (a.playState !== "running") return false;
          const end = Number(a.effect?.getComputedTiming().endTime ?? 0);
          return Number.isFinite(end) && end <= 3_000;
        }).length,
    );
    if (running === 0) break;
    await page.waitForTimeout(100);
  }
}

async function boxOf(target: Locator): Promise<Box | null> {
  if (!(await target.isVisible())) return null;
  return target.boundingBox();
}

export class Director {
  readonly #steps: ManifestStep[] = [];
  #t0 = 0;

  constructor(
    readonly page: Page,
    readonly slug: string,
    readonly dir: string,
  ) {}

  /** Epoch ms of the session video's first frame. */
  set videoStart(t0: number) {
    this.#t0 = t0;
  }

  get steps(): readonly ManifestStep[] {
    return this.#steps;
  }

  /** Clicks `target`. */
  click(
    target: Locator,
    say: string,
    options: StepOptions = {},
  ): Promise<void> {
    return this.#step("click", target, say, options, async () => {
      await target.click();
    });
  }

  /** Clicks into `target` and types `text` at a human pace. */
  type(target: Locator, text: string, say: string): Promise<void> {
    return this.#step(
      "type",
      target,
      say,
      {},
      async () => {
        await target.click();
        await target.pressSequentially(text, { delay: 70 });
      },
      text,
    );
  }

  /** Points at `target` without acting: a pause to explain what is shown. */
  show(target: Locator, say: string): Promise<void> {
    return this.#step("show", target, say, {}, async () => {});
  }

  async #step(
    kind: StepKind,
    target: Locator,
    say: string,
    options: StepOptions,
    act: () => Promise<void>,
    text?: string,
  ): Promise<void> {
    const n = String(this.#steps.length + 1).padStart(2, "0");
    await test.step(`${n} ${kind}: ${say}`, async () => {
      await expect(target).toBeVisible();
      if (kind !== "show") await target.hover();
      await settle(this.page);
      const preBox = await boxOf(target);
      const pre = await this.#shot(`${n}-pre.png`);
      const actionStart = Date.now();
      await act();
      if (options.prompt !== undefined) {
        const dialog = this.page.getByTestId("app-dialog");
        await dialog.getByTestId("app-dialog-input").fill(options.prompt);
        await dialog.getByTestId("app-dialog-confirm").click();
        await expect(dialog).toBeHidden();
      }
      await settle(this.page);
      const settled = Date.now();
      // The target may be gone (a closed dialog); keep the last known box.
      const postBox = (await boxOf(target).catch(() => null)) ?? null;
      const post = await this.#shot(`${n}-post.png`);
      this.#steps.push({
        kind,
        say,
        ...(text === undefined ? {} : { text }),
        pre,
        post,
        preBox,
        postBox,
        actionStartMs: actionStart - this.#t0,
        settledMs: settled - this.#t0,
      });
    });
  }

  async #shot(name: string): Promise<string> {
    const png = await this.page.screenshot({ caret: "hide" });
    await writeFile(join(this.dir, name), png);
    // The VRT part: every pre/post frame has a reviewed baseline.
    expect.soft(png).toMatchSnapshot([this.slug, name]);
    return name;
  }
}

type TutorialMeta = { slug: string; title: string };

/**
 * Declares a tutorial. `setup` runs before filming (fresh server, any
 * preparation the viewer should not see); `script` is filmed.
 */
export function tutorial(
  meta: TutorialMeta,
  script: (director: Director, page: Page) => Promise<void>,
  setup: (page: Page) => Promise<void> = (page) =>
    page.goto("/").then(() => undefined),
): void {
  test(meta.title, async ({ page }) => {
    test.setTimeout(120_000);
    const dir = join(CAPTURE_DIR, meta.slug);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await setup(page);

    const director = new Director(page, meta.slug, dir);
    let firstFrame: number | null = null;
    const video = "session.webm";
    await page.screencast.start({
      path: join(dir, video),
      size: VIEWPORT,
      fps: 30,
      quality: 90,
      onFrame: ({ timestamp }) => {
        firstFrame ??= timestamp;
        return Promise.resolve();
      },
    });
    await expect.poll(() => firstFrame).not.toBeNull();
    director.videoStart = firstFrame ?? Date.now();
    // A beat of the starting screen before the first step.
    await page.waitForTimeout(500);

    await script(director, page);

    await page.waitForTimeout(500);
    await page.screencast.stop();
    const manifest: Manifest = {
      version: 1,
      slug: meta.slug,
      title: meta.title,
      viewport: VIEWPORT,
      video,
      steps: [...director.steps],
    };
    await writeFile(
      join(dir, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
  });
}

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { captureFor } from "./storyCaptures";

// Discover stories from the static build, then apply the region and theme
// policy in storyCaptures.ts. Storybook play tests don't depend on that policy.

interface IndexEntry {
  type: "story" | "docs";
  id: string;
  title: string;
  name: string;
  tags?: string[];
}

const INDEX = resolve(import.meta.dirname, "../storybook-static/index.json");

function loadStories(): IndexEntry[] {
  let raw: string;
  try {
    raw = readFileSync(INDEX, "utf8");
  } catch {
    throw new Error(
      `${INDEX} not found — build Storybook first (\`just vrt\` does this)`,
    );
  }
  const index = JSON.parse(raw) as { entries: Record<string, IndexEntry> };
  return Object.values(index.entries).filter((e) => e.type === "story");
}

type RenderPhase = string | undefined;

// Storybook's MINIMAL_VIEWPORTS (storybook/viewport). Stories pick one via
// `globals.viewport.value` or `parameters.viewport.defaultViewport`; that is
// only applied by the Storybook manager UI, so the test resizes itself.
const VIEWPORTS: Record<string, { width: number; height: number }> = {
  mobile1: { width: 320, height: 568 },
  mobile2: { width: 414, height: 896 },
  tablet: { width: 834, height: 1112 },
  desktop: { width: 1280, height: 1024 },
};

// Per-story capture sizes that differ from the 1280×800 default (and from the
// story's own Storybook viewport, which only affects the manager UI).
const SIZE_OVERRIDES: Record<string, { width: number; height: number }> = {
  "pages-landing--no-projects": { width: 1920, height: 1080 },
};

// `Pages/*` stories render whole app views: capture them at FullHD, the most
// common desktop resolution, so baselines reflect real-world layout instead
// of the 1280×800 harness default.
const FULL_HD = { width: 1920, height: 1080 };

function pagesDefaultSize(
  story: IndexEntry,
): { width: number; height: number } | undefined {
  return story.title.startsWith("Pages/") ? FULL_HD : undefined;
}

async function waitForStory(page: Page): Promise<void> {
  const shown = await page.waitForFunction(() => {
    const cls = document.body.classList;
    if (cls.contains("sb-show-errordisplay")) return "error";
    return cls.contains("sb-show-main") ? "main" : false;
  });
  expect(await shown.jsonValue(), "story rendered without error").toBe("main");
  // Play functions run after the first render; wait for every story render
  // to reach a terminal phase ("finished" in Storybook 10).
  await page.waitForFunction(() => {
    const renders =
      (
        window as unknown as {
          __STORYBOOK_PREVIEW__?: { storyRenders?: { phase?: RenderPhase }[] };
        }
      ).__STORYBOOK_PREVIEW__?.storyRenders ?? [];
    const done = ["finished", "completed", "errored", "aborted"];
    return renders.every((r) => r.phase && done.includes(r.phase));
  });
  await page.evaluate(() => document.fonts.ready);
}

// Gives the story a definite, viewport-sized height — the same box the app
// shell hands a page. Without it the whole ancestor chain above a story is
// auto-height, and a canvas SVG sized `width:100%; height:100%` falls back to
// its *intrinsic aspect ratio* (an `h-full` with no definite parent means
// `auto`), so the document grows to the SVG's ratio-driven height instead of
// the viewport's.
//
// That made `fullPage: true` self-referential: capturing resizes the viewport
// to the document height, the page re-lays out, and the document height
// changes again — so the same story settled on a different size depending on
// timing (1280×960 vs the 1280×1280 the baselines happened to capture) and
// failed with "expected 1280×1280, received 1280×960". With a definite height
// the document is exactly the viewport, `fullPage` is the viewport, and a
// genuinely long page still expands and is captured in full.
//
// `!important` because this has to win against Storybook's own preview CSS,
// not because the value is contentious.
async function pinViewportHeight(page: Page): Promise<void> {
  await page.addStyleTag({
    content: "html, body, #storybook-root { height: 100% !important; }",
  });
}

// Waits until the page's scrollable size *and* every canvas stop changing.
// Pinning the height re-lays out the page, and a canvas story refits itself
// (`zoomToFill`) to the new box, so capturing straight away would race that —
// two consecutive identical samples, a frame apart, is enough; the loop is
// bounded so a permanently animating story still gets captured.
//
// Every rendered SVG counts, not just the first: in many stories the first is
// a 16px icon, not the diagram. And the viewBox counts, not just the box: a
// refit moves the diagram's camera (its viewBox) inside an unchanged box, and
// a sub-pixel camera step shifts label anti-aliasing while crisp-edged
// strokes stay put — a 1-pixel diff that depends on load timing.
async function waitForStableLayout(page: Page): Promise<void> {
  let previous = "";
  let stable = 0;
  for (let attempt = 0; attempt < 20; attempt++) {
    const current = await page.evaluate(() => {
      const root = document.documentElement;
      const canvases = [...document.querySelectorAll("svg")]
        .map((svg) => {
          const box = svg.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) return null;
          const viewBox = svg.getAttribute("viewBox") ?? "";
          return `${box.width}x${box.height}@${viewBox}`;
        })
        .filter((s) => s !== null);
      return `${root.scrollWidth}x${root.scrollHeight}:${canvases.join(";")}`;
    });
    stable = current === previous ? stable + 1 : 0;
    if (stable >= 2) return;
    previous = current;
    await page.evaluate(() => new Promise(requestAnimationFrame));
  }
}

// Monaco paints two pieces of chrome asynchronously, and both are timing
// dependent under load:
//
// - Scrollbars are *revealed* when the editor mounts and faded out by a JS
//   timer (`scrollbar.ts` adds `.invisible.fade` after ~360ms; the 800ms CSS
//   transition follows). A capture taken before the fade lands on a visible
//   slider, one after it on the editor background — the same story silkscreens
//   differently run to run.
// - The overview ruler draws onto a canvas that Monaco clears and repaints
//   whenever its settings change (the theme flip is one such change). A
//   capture between the clear and the repaint catches a blank ruler.
//
// Playwright's own screenshot stabilisation only requires two identical frames
// a moment apart, which both windows satisfy. So wait for each to reach its
// resting state before the capture: every scrollbar faded, every overview
// ruler painted. `canvas.decorationsOverviewRuler` is transparent until Monaco
// paints it, so "has an opaque pixel" means "painted". Bounded, and a story
// without an editor (no such nodes) returns immediately.
async function waitForMonacoChrome(page: Page): Promise<void> {
  await page
    .waitForFunction(
      () => {
        const scrollbars = [
          ...document.querySelectorAll(
            ".monaco-scrollable-element > .scrollbar",
          ),
        ];
        const faded = scrollbars.every((el) =>
          el.classList.contains("invisible"),
        );
        const rulersPainted = [
          ...document.querySelectorAll("canvas.decorationsOverviewRuler"),
        ].every((node) => {
          const canvas = node as HTMLCanvasElement;
          if (canvas.width === 0 || canvas.height === 0) return true;
          const data = canvas
            .getContext("2d")
            ?.getImageData(0, 0, canvas.width, canvas.height).data;
          if (!data) return true;
          for (let i = 3; i < data.length; i += 4) {
            if (data[i] !== 0) return true;
          }
          return false;
        });
        return faded && rulersPainted;
      },
      undefined,
      // Interval polling, not the default `raf`: a backgrounded page throttles
      // requestAnimationFrame (and screenshots run under load), so an rAF poll
      // can miss the fade for seconds.
      { timeout: 5000, polling: 100 },
    )
    .catch(() => {});
}

// Monaco's text cursor is a DOM node whose visibility a JavaScript interval
// toggles (~500 ms, viewCursors.js `_cursorFlatBlinkInterval`) while the
// editor has focus. Neither Playwright guard covers it: `caret: "hide"` only
// sets `caret-color` (Monaco's cursor is a styled div, not the native caret),
// and `animations: "disabled"` only finishes CSS animations/transitions,
// which the JS interval is not. So a capture races the blink: it can land on
// a frame with the cursor showing (~37 px of `--color-primary` over one text
// line), which both destabilises Playwright's two-stable-frames check ("Failed
// to take two consecutive stable screenshots") and diffs against baselines
// captured with it hidden.
//
// Hide the cursor node itself: scoped to Monaco's cursor, so nothing else —
// in particular the input focus rings baselines deliberately capture — is
// touched, and every blink phase renders identically. (A plain
// `activeElement.blur()` also stops the blink, but it strips focus rings from
// every focused input: ~60 stories then failed 100% deterministically, so it
// is the wrong tool.) Run it after every wait, just before the capture.
async function hideBlinkingCursors(page: Page): Promise<void> {
  await page.addStyleTag({
    content: ".monaco-editor .cursor { visibility: hidden !important; }",
  });
}

// Storybook applies `globals=theme:...` only *after* the story has rendered:
// `data-theme` lands ~0.5 s into the page's life (probe timelines). The app
// watches that attribute and re-defines its Monaco themes, and Monaco then
// rebuilds the overview ruler: the re-render clears the ruler canvas, and
// whether a follow-up render repaints it is a scheduling race — in CI the
// canvas stayed blank in 54/200 probe loads (27%), which is exactly the suite's
// flake rate for `pages-code--default light` (5/20 baseline runs; the failing
// captures are byte-identical and miss the ruler's 1px border + cursor zone).
// `waitForMonacoChrome`'s 5s bound then expires and the capture is blank.
//
// Applying the theme *before* the editor mounts makes Storybook's later flip
// idempotent (same attribute value, same colours): no mid-life re-theme, no
// ruler rebuild, the mount-time paint survives. Run before `page.goto`; it
// re-arms itself for the viewport reload too.
async function settleThemeEarly(page: Page, theme: string): Promise<void> {
  await page.addInitScript((value: string) => {
    const apply = () => {
      const root = document.documentElement;
      if (root && !root.getAttribute("data-theme")) {
        root.setAttribute("data-theme", value);
      }
    };
    apply();
    // The attribute must be set as soon as <html> exists; document_start
    // init scripts can run before the element does.
    new MutationObserver(apply).observe(document, { childList: true });
  }, theme);
}

// Hover-revealed chrome (CSS `group-hover`) only appears for a real pointer,
// and a story's play function dispatches synthetic events, so a story opts in
// with `parameters.vrtHoverText`: the VRT hovers the element whose exact text
// matches before the screenshot.
async function storyHoverText(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const story = (
      window as unknown as {
        __STORYBOOK_PREVIEW__?: {
          currentRender?: {
            story?: { parameters?: { vrtHoverText?: unknown } };
          };
        };
      }
    ).__STORYBOOK_PREVIEW__?.currentRender?.story;
    const text = story?.parameters?.vrtHoverText;
    return typeof text === "string" ? text : undefined;
  });
}

async function storyViewport(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const story = (
      window as unknown as {
        __STORYBOOK_PREVIEW__?: {
          currentRender?: {
            story?: {
              storyGlobals?: { viewport?: { value?: string } };
              parameters?: { viewport?: { defaultViewport?: string } };
            };
          };
        };
      }
    ).__STORYBOOK_PREVIEW__?.currentRender?.story;
    return (
      story?.storyGlobals?.viewport?.value ??
      story?.parameters?.viewport?.defaultViewport
    );
  });
}

async function captureBox(page: Page, selector: string) {
  const target = page.locator(selector);
  await expect(target).toHaveCount(1);
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  if (!box) throw new Error(`VRT target has no bounding box: ${selector}`);
  return box;
}

// Clips to the union of the target and context element boxes, grown by
// padding and clamped to the viewport. Used for focused captures: compare
// only the subject and its necessary context, not the whole viewport.
async function captureClip(
  page: Page,
  target: string,
  context: string | undefined,
  padding: number,
) {
  const subject = await captureBox(page, target);
  const neighbor = context ? await captureBox(page, context) : subject;
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("A cropped VRT capture needs a viewport");
  const x = Math.max(0, Math.floor(Math.min(subject.x, neighbor.x) - padding));
  const y = Math.max(0, Math.floor(Math.min(subject.y, neighbor.y) - padding));
  const right = Math.min(
    viewport.width,
    Math.ceil(
      Math.max(subject.x + subject.width, neighbor.x + neighbor.width) +
        padding,
    ),
  );
  const bottom = Math.min(
    viewport.height,
    Math.ceil(
      Math.max(subject.y + subject.height, neighbor.y + neighbor.height) +
        padding,
    ),
  );
  expect(right - x, `width of VRT crop for ${target}`).toBeGreaterThan(0);
  expect(bottom - y, `height of VRT crop for ${target}`).toBeGreaterThan(0);
  return { x, y, width: right - x, height: bottom - y };
}

for (const story of loadStories()) {
  const capture = captureFor(story);
  if (!capture) continue;
  for (const theme of capture.themes) {
    test(`${story.id} ${theme}`, async ({ page }, testInfo) => {
      testInfo.annotations.push(
        { type: "story", description: `${story.title} / ${story.name}` },
        { type: "storyId", description: story.id },
        { type: "theme", description: theme },
      );

      // Netrunner is a dark-grounded theme.
      await page.emulateMedia({
        colorScheme: theme === "light" ? "light" : "dark",
      });
      await settleThemeEarly(page, theme);
      await page.goto(
        `/iframe.html?id=${story.id}&viewMode=story&globals=theme:${theme}`,
        { waitUntil: "networkidle" },
      );
      await waitForStory(page);

      const viewport = await storyViewport(page);
      const size =
        SIZE_OVERRIDES[story.id] ??
        (viewport ? VIEWPORTS[viewport] : undefined) ??
        pagesDefaultSize(story);
      if (size) {
        // Reload so layouts measured on mount see the final size.
        await page.setViewportSize(size);
        await page.reload({ waitUntil: "networkidle" });
        await waitForStory(page);
      }
      testInfo.annotations.push({
        type: "viewport",
        description: size
          ? `${viewport ?? "override"} ${size.width}×${size.height}`
          : "default 1280×800",
      });

      await pinViewportHeight(page);
      await waitForStableLayout(page);
      await waitForMonacoChrome(page);
      await hideBlinkingCursors(page);

      const hoverText = await storyHoverText(page);
      if (hoverText !== undefined) {
        await page.getByText(hoverText, { exact: true }).first().hover();
      }

      if (capture.hide) {
        await page.addStyleTag({
          content: `${capture.hide} { visibility: hidden !important; }`,
        });
      }
      const filename = `${story.id}--${theme}.png`;
      if (capture.target) {
        const clip = await captureClip(
          page,
          capture.target,
          capture.context,
          capture.padding ?? 0,
        );
        await expect(page).toHaveScreenshot(filename, {
          clip,
          ...(capture.maxDiffPixels !== undefined && {
            maxDiffPixels: capture.maxDiffPixels,
          }),
        });
      } else {
        await expect(page).toHaveScreenshot(filename, {
          fullPage: capture.fullPage ?? false,
          ...(capture.maxDiffPixels !== undefined && {
            maxDiffPixels: capture.maxDiffPixels,
          }),
        });
      }
    });
  }
}

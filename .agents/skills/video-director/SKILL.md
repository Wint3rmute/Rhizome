---
name: video-director
description: Write, update and render Rhizome's video tutorials (media/videos/, media/tutorials/). Use when asked to make a new tutorial video, change an existing one, or refresh videos after a UI change.
---

# Directing Rhizome video tutorials

You write a short script of steps. The pipeline handles everything else:
recording against a fresh server, cursor motion, click ripples, highlight
rings, arrows, subtitles and timing. You should not need to read the
recorder (`media/tutorials/director.ts`) or the Remotion composition
(`media/remotion/src/tutorial/`). If you find you need to, the task is
probably a pipeline change rather than directing, so say so.

Videos are **silent**. Narration is shown only as subtitles.

## Files

| Path | What it is |
| --- | --- |
| `media/tutorials/<slug>.tutorial.ts` | The script. The only file you normally edit. |
| `media/videos/<slug>.mp4` | Rendered video (Git LFS). Generated, never hand-edited. |
| `media/videos/<slug>/NN-pre.png`, `NN-post.png` | The screen before and after step `NN` (Git LFS). These are VRT baselines that CI compares. |
| `media/videos/README.md` | Human-facing overview of the pipeline. |

## The script

```ts
import { tutorial } from "./director";

tutorial(
  { slug: "connect-components", title: "Connect two components" },
  async (t, page) => {
    await t.click(target, "What the viewer should understand.");
    await t.type(target, "text to type", "Narration.");
    await t.show(target, "Narration.");
  },
  // optional: unfilmed setup, default is page.goto("/")
  async (page) => { await page.goto("/"); },
);
```

- `slug` is kebab-case and names every output file. `title` appears on the
  opening title card.
- Each tutorial gets its **own fresh server with an empty data dir**: no
  projects exist, and the first project you create opens the guided tour
  (skip it with a `click` step, or film it).
- Filming starts after `setup`. Use `setup` to reach the starting screen
  without showing how you got there. Everything in the script body is filmed.

### Verbs

| Verb | Use for | On screen |
| --- | --- | --- |
| `t.click(target, say, { prompt? })` | Buttons, links, tabs, list items. | Cursor glides to the target (ring around it), rests 1 s, clicks with a ripple, then the real footage of the app reacting, then the result held while the subtitle is read. |
| `t.type(target, text, say)` | Text fields. Clicks the field, then types at a human pace. | Like `click`, with the typing visible in the footage. |
| `t.show(target, say)` | Pointing at something without acting, e.g. explaining a panel. | The current screen, a ring plus an arrow pointing at the target. No cursor. |

`prompt` answers a native browser `prompt()` that the click opens, e.g. the
project name when creating a project. Native dialogs are invisible in the
video, so mention the name in the narration if it matters.

Not supported yet: drag and drop, keyboard shortcuts, scrolling, hover-only
steps. Don't fake them with raw `page.*` calls between steps: anything done
outside a verb happens off-timeline, and the video will jump. Ask for the
verb to be added to the director instead.

### Targets

Use Playwright locators, in this order of preference:

1. `page.getByRole("button" | "link" | "tab" | ..., { name: "Visible label" })`
2. `page.getByTestId("...")`. Find ids with
   `grep -rn 'data-testid=' web/src --include=*.svelte`.
3. `page.getByText(...)`, or a CSS locator scoped from a role,
   e.g. `page.locator(".tour-root").getByRole("dialog")`.

The target must be **visible** when the step starts. Its box is what the
cursor, ring and arrow aim at, so pick the element the viewer should look
at (the button, not the whole toolbar). The e2e helpers in
`web/e2e/helpers.ts` and the existing specs in `web/e2e/` show working
locators for most screens.

### Narration

- One short sentence per step, about 60 characters, at most two lines. The
  hold time grows with length (15 characters per second).
- Say **why** or **what to notice**, not the mouse mechanics: "Pick the
  Quadcopter Drone and give your copy a name", not "Click the Quadcopter
  Drone button".
- Use the UI's own words for labels.
- 4 to 8 steps per video. Split longer stories into several tutorials.

## Workflow

1. Write or edit `media/tutorials/<slug>.tutorial.ts`.
2. Record and accept the screenshots: `just video-frames-accept -g "<title>"`.
   This builds the server if needed, records, and writes the baselines to
   `media/videos/<slug>/`.
3. **Review the stills before rendering**: read every
   `media/videos/<slug>/NN-pre.png` and `NN-post.png` in order. Each `pre` should
   show the target that the step's narration talks about, and each `post`
   should show the outcome. This is fast and catches most script mistakes.
4. Render: `just video-renders`. It re-records every tutorial and writes
   `media/videos/<slug>.mp4`. For a quick look without watching the whole video,
   extract a few frames with ffmpeg.
5. Commit the script, the PNGs and the MP4 together, e.g.
   `docs(videos): add the "Connect two components" video tutorial`. Use
   `docs` because tutorials are documentation and stay out of the
   changelog.

After a UI change breaks the screenshots (CI's `video-frames` job fails):
`just video-renders --update-snapshots=all`, review the changed PNGs as in step 3,
and commit them along with the re-rendered MP4.

## Troubleshooting

- **A step times out waiting for the target:** the locator doesn't match or
  the element isn't visible yet. Check the previous step's `post` PNG in
  `media/remotion/public/tutorial-captures/<slug>/` for what was actually on screen.
- **Screenshots differ between runs:** something on screen is
  time-dependent. Ambient CSS loops are frozen automatically, so look for
  clocks, relative dates or random ids. A real fix belongs in the director
  or the app. Never loosen the comparison threshold to hide it.
- **The PNGs are tiny text files or decoding fails:** they are LFS
  pointers. Run `git lfs pull --include="media/videos/**"`, then
  `git lfs checkout media/videos`.
- **The pacing feels off:** timing constants (1 s dwell, half of each
  action recording, reading speed) live in
  `media/remotion/src/tutorial/timeline.ts`. Changing them is a pipeline
  change that affects every video. Re-render them all with `just video-renders`.

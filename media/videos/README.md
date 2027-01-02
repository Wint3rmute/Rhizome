# Video tutorials

Silent video tutorials of the Rhizome app, generated from scripts so they stay
current with the UI. Nothing here is edited by hand.

- `<slug>.mp4`: the rendered tutorial (Git LFS).
- `<slug>/NN-pre.png`, `<slug>/NN-post.png`: the screen right before and right
  after step `NN` (Git LFS). They are visual regression baselines: CI fails
  when the app no longer looks like this.

## Launch screenshots

`just video-frames -g Launch` checks six PNGs in `media/videos/launch/`.
The launch scripts capture the drone and flight controller diagrams, the
diagnostics card, and the initial Modeling, Connections and Flows screens.
They skip animation frames, Remotion overlays and video encoding. This leaves
existing launch footage untouched.

After an intentional change, run `just video-frames-accept -g Launch`, review
the changed PNGs and commit them with Git LFS. CI compares them alongside the
tutorial screenshots and includes differences in the same Playwright report.

## How it works

1. **Script** (`media/tutorials/<slug>.tutorial.ts`): a list of steps, each a
   target (a Playwright locator) and a line of narration. Steps are `click`,
   `type` and `show` (point at something without acting). The script says
   nothing about timing, cursor motion or framing.
2. **Recording** (`media/tutorials/director.ts`): starts `rhizome web` over a
   fresh data dir (`media/tutorials/server.ts`) at 1920x1080 with motion on, and records
   one screencast of the whole session. For each step it hovers the target,
   saves the pre screenshot and the target's bounding box, acts, waits for
   the app to settle, then saves the post screenshot and box. Ambient loops
   (the landing background) are frozen so screenshots are deterministic. The
   capture bundle (`manifest.json`, screenshots, `session.webm`) goes to
   `media/remotion/public/tutorial-captures/<slug>/` (gitignored).
3. **Composition** (`media/remotion/src/tutorial/`): the Remotion `Tutorial`
   composition turns a bundle into a video. Each step plays as the pre
   screenshot while a large synthetic cursor glides to the target and a ring
   marks it, a one-second pause on the target before the click (with a
   ripple), the first half of the real session footage of the action (the
   second half is only the recorder waiting for the app to settle), and the
   post screenshot held long enough to read the subtitle. `show` steps point
   at the target with an arrow. Timing comes from the capture and from the
   narration length (15 characters per second).

## Commands

```bash
just video-frames          # record all tutorials, compare screenshots (CI runs this)
just video-frames-accept   # re-baseline changed screenshots; review the diff
just video-renders             # record, then render every media/videos/<slug>.mp4
just video-renders --update-snapshots=all   # both at once after a UI change
```

## Adding a tutorial

Write `media/tutorials/<slug>.tutorial.ts`:

```ts
import { tutorial } from "./director";

tutorial({ slug: "my-tutorial", title: "Do the thing" }, async (t, page) => {
  await t.click(page.getByRole("button", { name: "New project" }), "Start a project.", {
    prompt: "My project", // answers the native name prompt
  });
  await t.type(page.getByTestId("some-input"), "battery", "Name it.");
  await t.show(page.getByTestId("diagnostics-status-bar"), "Watch the score.");
});
```

Then run `just video-frames-accept` and `just video-renders`, and commit the
screenshots and the video.

Agents directing new videos: see the `video-director` skill in
`.agents/skills/video-director/SKILL.md`.

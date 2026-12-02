# Visual regression tests (VRT)

Storybook screenshots are diffed against committed baselines in
`__screenshots__/`, with a static review gallery. The same run also captures
the landing-page background screenshots
(light theme, `apollo-11` example) — see `backgrounds.spec.ts`. Their VRT
baselines are the source of truth; `just vrt-accept` copies the four captures
over to `src/screenshots/background_*.png`, the regular files the app bundles
(the LFS baselines themselves can't be bundled).

```bash
just vrt              # rebuild wasm + Storybook, screenshot, diff
just vrt-quick        # same, reusing the existing storybook-static/ build
just vrt -g navbar    # extra args go to Playwright (filter by story id)
just vrt-accept       # re-baseline everything that changed / is new
```

Every run writes `web/vrt-report/index.html` (gitignored). Open it straight from
disk. It lists changed, new and broken stories with slider, side-by-side and
diff views, a per-story "copy accept command" (`cp` of the new image over the
baseline), and a grid of the unchanged baselines.

- **New story:** component stories are picked up automatically from
  `storybook-static/index.json`. For a `Pages/*` story, choose a capture region
  and themes in `storyCaptures.ts` only if it adds visual coverage. The first
  run shows a new capture as "New" and writes its baseline.
- **Opt out:** add `tags: ["no-vrt"]` to a story. Its play function still runs
  under `just test`; only the screenshot is skipped. Delete its baselines in
  `__screenshots__/` too.
- **Viewports:** the layout uses the Storybook story viewport, 1920×1080 for
  desktop `Pages/*`, or the 1280×800 harness default. A region capture trims
  the comparison without resizing the story.
- Not part of `just test` (separate `playwright.vrt.config.ts`); CI runs it in
  the `visual-regressions` job.

## What gets a screenshot

Every screenshot costs CI time (×2 for the themes), so a story is screenshotted
only when it shows something no other baseline does. Keep:

- **Full walkthrough** (`Tour/Walk`). Use whole workspace or mobile captures
  for states where the arrangement of neighboring regions is under test.
- **The diagram gallery** (`Diagrams/DiagramStaticView`): one story per
  rendering feature.
- **At least one per popup / complex widget** (modals, menus, inspectors,
  palette), plus variants that add visibly new UI: banners, error states,
  open dropdowns.

Opt out behaviour-only stories (their screenshot matches the default state),
near-duplicate variants, and small widgets already visible on a full page.
Choose themes per page state; component stories default to light and dark and
can add Netrunner with `vrt-netrunner`. Capture only the subject and any
necessary context. Landing and Projects render with the real bundled
backgrounds (`src/screenshots/background_*.png`, refreshed from the live
`backgrounds.spec.ts` captures via `just vrt-accept`).

## Git LFS

Baselines (`__screenshots__/*.png`) are stored in Git LFS (see the repo-root
`.gitattributes`). After cloning, run `git lfs install && git lfs pull`. Without
LFS the PNGs are small text pointer files and every story shows as changed. A CI
job running `just vrt` needs `lfs: true` on `actions/checkout`.

## Deterministic rendering

Baselines are only comparable if every machine rasterises identically, so
`playwright.vrt.config.ts` refuses to run outside the Nix dev shell:

- **Fonts:** the flake exports `RHIZOME_VRT_FONTCONFIG_FILE`, a fontconfig that
  exposes only pinned DejaVu / Liberation / Noto Color Emoji fonts (every
  family, including `system-ui`, falls back to DejaVu Sans) with fixed hinting
  and antialiasing. Host fonts never leak in.
- **Raster:** Chromium runs with software GL, no GPU compositing, sRGB colour
  profile and no LCD / subpixel text.

After bumping nixpkgs (new font or Chromium versions), expect a one-off
re-baseline with `just vrt-accept`.

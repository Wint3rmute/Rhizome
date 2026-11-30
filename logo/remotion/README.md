# Remotion video

Remotion compositions for Rhizome, built from the brand assets in `logo/`
(see `logo/README.md`). The project shares `logo/package.json` with the
brand generators; its sources live in `logo/remotion/`.

- Composition `RhizomeIntro` (`src/Composition.tsx`): 1920×1080, 30 fps,
  300 frames (10 s). The molecule mark
  (`logo/remotion/public/molecule-ref-white.svg`, also the Remotion
  project's static asset since it serves files from `public/`)
  springs in, "Rhizome" rises letter by letter, then the subtitle fades in.
- Composition `SocialReveal` (`src/SocialReveal.tsx`): 2560×1280, 30 fps,
  240 frames (8 s). A Remotion staging of `logo/src/social-reveal.mjs`:
  the landing gradient fades in, the mark springs in large and centered
  with "Rhizome" rising beside it, the lockup docks to the upper left,
  the two app screenshots slide up from the bottom (back first, then
  front), and the tagline fades in below.
- Rendered output: `remotion/out/*.mp4` (gitignored — re-render with the
  command below). Copies are committed through Git LFS under
  `logo/renders/video/` (`rhizome-remotion-title.mp4`,
  `rhizome-remotion-social.mp4`, each with a `.jpg` poster still),
  alongside the other brand videos.

## Commands

Run everything through the repo's Nix devshell so Node matches the pinned
toolchain (`nix develop --command …`). Dependencies are installed once for
the whole `logo/` directory:

```console
nix develop --command bash -c 'cd logo && npm ci'
```

Remotion commands run from `logo/` (the Remotion root — `logo/package.json`
and `logo/remotion.config.ts`, which points the entry file and `public/`
dir at `remotion/`), or via the `remotion:*` scripts in `logo/package.json`
(`npm run remotion:lint`, …).

**Preview (Remotion Studio)**

```console
just remotion
```

This installs `logo/` dependencies and starts a long-running server — don't
run it as an AI agent, just share the printed URL with the user. (The manual
equivalent is `nix develop --command bash -c 'cd logo && npx remotion
studio'`.)

**Render the video**

Remotion's bundled browser and ffmpeg are dynamically linked and do not run
on NixOS, so point Remotion at the Nix-provided ones (the same browsers
`nix/tasks.nix` pins for e2e/VRT):

```console
nix develop --command bash -c '\
  cd logo && \
  FFBIN=$(dirname $(command -v ffmpeg)) && \
  mkdir -p /tmp/remotion-nix-bin && \
  ln -sf "$FFBIN/ffmpeg" "$FFBIN/ffprobe" /tmp/remotion-nix-bin/ && \
  ln -sf "$PWD/node_modules/@remotion/compositor-linux-x64-gnu/remotion" /tmp/remotion-nix-bin/remotion && \
  BROWSER=$(realpath "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell") && \
  npx remotion render <composition-id> remotion/out/<name>.mp4 \
    --browser-executable="$BROWSER" \
    --binaries-directory=/tmp/remotion-nix-bin'
```

Composition IDs: `RhizomeIntro` → `remotion/out/first-video.mp4`,
`SocialReveal` → `remotion/out/social-reveal.mp4`.

**Render a still** (no ffmpeg involved, useful for quick checks):

```console
nix develop --command bash -c '\
  cd logo && \
  BROWSER=$(realpath "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell") && \
  npx remotion still SocialReveal remotion/out/still.png --frame=220 --browser-executable="$BROWSER"'
```

## Docs

- [Remotion fundamentals](https://www.remotion.dev/docs/the-fundamentals)
- [Render CLI](https://www.remotion.dev/docs/cli/render.md)
- Project skills are local-only (see `logo/.gitignore`) — reinstall them
  with `npx remotion skills add` from `logo/remotion/`; versions are
  recorded in `skills-lock.json`. The useful ones here are
  `remotion-create`, `remotion-studio` and `remotion-render`.

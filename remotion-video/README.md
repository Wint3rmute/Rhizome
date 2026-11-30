# Remotion video

Remotion compositions for Rhizome, built from the brand assets in `logo/`
(see `logo/README.md`).

- Composition `RhizomeIntro` (`src/Composition.tsx`): 1920×1080, 30 fps,
  300 frames (10 s). The molecule mark
  (`logo/renders/molecule/molecule-ref-white.svg`, copied to
  `public/molecule-white.svg` since Remotion serves assets from `public/`)
  springs in, "Rhizome" rises letter by letter, then the subtitle fades in.
- Composition `SocialReveal` (`src/SocialReveal.tsx`): 2560×1280, 30 fps,
  240 frames (8 s). A Remotion staging of `logo/src/social-reveal.mjs`:
  the landing gradient fades in, the mark springs in large and centered
  with "Rhizome" rising beside it, the lockup docks to the upper left,
  the two app screenshots slide up from the bottom (back first, then
  front), and the tagline fades in below.
- Rendered output: `out/*.mp4` (gitignored, like the scaffold's default —
  re-render with the command below). Copies are committed through Git LFS
  under `logo/renders/video/` (`rhizome-remotion-title.mp4`,
  `rhizome-remotion-social.mp4`, each with a `.jpg` poster still),
  alongside the other brand videos.

## Commands

Run everything through the repo's Nix devshell so Node matches the pinned
toolchain (`nix develop --command …`).

**Install dependencies**

```console
nix develop --command bash -c 'cd remotion-video && npm ci'
```

**Preview (Remotion Studio)**

```console
nix develop --command bash -c 'cd remotion-video && npx remotion studio'
```

This starts a long-running server — don't run it as an AI agent, just share
the printed URL with the user.

**Render the video**

Remotion's bundled browser and ffmpeg are dynamically linked and do not run
on NixOS, so point Remotion at the Nix-provided ones (the same browsers
`nix/tasks.nix` pins for e2e/VRT):

```console
nix develop --command bash -c '\
  FFBIN=$(dirname $(command -v ffmpeg)) && \
  mkdir -p /tmp/remotion-nix-bin && \
  ln -sf "$FFBIN/ffmpeg" "$FFBIN/ffprobe" /tmp/remotion-nix-bin/ && \
  ln -sf "$PWD/node_modules/@remotion/compositor-linux-x64-gnu/remotion" /tmp/remotion-nix-bin/remotion && \
  cd remotion-video && \
  BROWSER=$(realpath "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell") && \
  npx remotion render <composition-id> out/<name>.mp4 \
    --browser-executable="$BROWSER" \
    --binaries-directory=/tmp/remotion-nix-bin'
```

Composition IDs: `RhizomeIntro` → `out/first-video.mp4`,
`SocialReveal` → `out/social-reveal.mp4`.

**Render a still** (no ffmpeg involved, useful for quick checks):

```console
nix develop --command bash -c '\
  cd remotion-video && \
  BROWSER=$(realpath "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell") && \
  npx remotion still RhizomeIntro out/still.png --frame=150 --browser-executable="$BROWSER"'
```

## Docs

- [Remotion fundamentals](https://www.remotion.dev/docs/the-fundamentals)
- [Render CLI](https://www.remotion.dev/docs/cli/render.md)
- Project skills are local-only (see `.gitignore`) — reinstall them with
  `npx remotion skills add`; versions are recorded in `skills-lock.json`.
  The useful ones here are `remotion-create`, `remotion-studio` and
  `remotion-render`.

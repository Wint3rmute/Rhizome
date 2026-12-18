# Remotion video

Remotion compositions for Rhizome, built from the brand assets in `media/`
(see `media/README.md`). The project shares `media/package.json` with the
brand generators; its sources live in `media/remotion/`.

- Composition `Intro` (`src/intro/`): 1920×1080, 60 fps, 300 frames (5 s),
  with a `variant` prop (`light`/`dark`, default light). The logo "appear"
  animation: the network sprouts from the hub (organic shapes blended in a
  WebGL signed-distance shader), breathes, settles into the exact mark,
  slides into the lockup position while "Rhizome" rises letter by letter.
  The motion model (`src/intro/sim.ts`) is a 1:1 port of the retired
  headless-Chromium pipeline (`media/src/intro.mjs`), driven per frame from
  a precomputed, deterministic spring simulation. Rendered output (MP4 +
  poster still per variant) is committed through Git LFS under
  media/renders/video/` — `just media` does all of it.
- Composition `SocialReveal` (`src/SocialReveal.tsx`): 2560×1280, 30 fps,
  240 frames (8 s). The social-preview video, staged in Remotion (the old
  headless-Chromium pipeline is retired): the landing gradient fades in,
  the real logo intro (`intro-light.mp4`, background removed with a
  multiply blend) replays large and centered at 1.5x, crossfades into the
  lockup SVG sized to the clip's settled end frame, which docks to the
  upper left, the two app screenshots slide up from the bottom (back
  first, then front), and the bullet list fades in below. `intro-light.mp4`
  in `public/` is a symlink to the Intro composition's light render, so it
  is always current after re-rendering the intro.
- Composition `Tutorial` (`src/tutorial/`): 1920×1080, 30 fps, length
  from its capture bundle. Renders a video tutorial from a bundle recorded
  by `media/tutorials/` (props: `capture`, a folder under `public/`). See
  `media/videos/README.md`; `just video-renders` records and renders them all.
- Rendered output: `remotion/out/*.mp4` (gitignored — re-render with the
  command below, or `just media` from the repo root). A copy of the
  social video is committed through Git LFS under `media/renders/video/`
  (`rhizome-remotion-social.mp4` with a `.jpg` poster still), alongside the
  other brand videos. That poster doubles as the repo's social preview
  image: it is a still of `SocialReveal`'s last frame, refreshed with the
  `still` command below (`--frame=239`) and scaled to 1920px wide
  (`ffmpeg -i still.png -vf scale=1920:-1 -q:v 3 poster.jpg`).
  `just media` regenerates the whole chain (SVGs, screenshots, intros,
  social preview) in dependency order.

## Commands

Run everything through the repo's Nix devshell so Node matches the pinned
toolchain (`nix develop --command …`). Dependencies are installed once for
the whole `media/` directory:

```console
nix develop --command bash -c 'cd media && npm ci'
```

Remotion commands run from `media/` (the Remotion root — `media/package.json`
and `media/remotion.config.ts`, which points the entry file and `public/`
dir at `remotion/`), or via the `remotion:*` scripts in `media/package.json`
(`npm run remotion:lint`, …).

**Preview (Remotion Studio)**

```console
just remotion
```

This installs `media/` dependencies and starts a long-running server — don't
run it as an AI agent, just share the printed URL with the user. (The manual
equivalent is `nix develop --command bash -c 'cd media && npx remotion
studio'`.)

**Render the video**

Remotion's bundled browser and ffmpeg are dynamically linked and do not run
on NixOS, so point Remotion at the Nix-provided ones (the same browsers
`nix/tasks.nix` pins for e2e/VRT):

```console
nix develop --command bash -c '\
  cd media && \
  FFBIN=$(dirname $(command -v ffmpeg)) && \
  mkdir -p /tmp/remotion-nix-bin && \
  ln -sf "$FFBIN/ffmpeg" "$FFBIN/ffprobe" /tmp/remotion-nix-bin/ && \
  ln -sf "$PWD/node_modules/@remotion/compositor-linux-x64-gnu/remotion" /tmp/remotion-nix-bin/remotion && \
  BROWSER=$(realpath "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell") && \
  npx remotion render <composition-id> remotion/out/<name>.mp4 \
    --browser-executable="$BROWSER" \
    --binaries-directory=/tmp/remotion-nix-bin'
```

On macOS the inner directory is `chrome-headless-shell-mac-arm64`
(Apple Silicon) or `chrome-headless-shell-mac-x64` (Intel) instead of
`chrome-headless-shell-linux64`, and `--binaries-directory` is unnecessary
(Remotion's bundled ffmpeg/compositor run fine there — only NixOS needs
the override).

Composition ID: `Intro` (pass `--props='{"variant":"dark"}'` for the dark
render) and `SocialReveal` → `remotion/out/social-reveal.mp4`.

**Render a still** (no ffmpeg involved, useful for quick checks):

```console
nix develop --command bash -c '\
  cd media && \
  BROWSER=$(realpath "$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell") && \
  npx remotion still SocialReveal remotion/out/still.png --frame=220 --browser-executable="$BROWSER"'
```

(Same macOS directory swap as above.)

## Docs

- [Remotion fundamentals](https://www.remotion.dev/docs/the-fundamentals)
- [Render CLI](https://www.remotion.dev/docs/cli/render.md)
- Project skills are local-only (see `media/.gitignore`) — reinstall them
  with `npx remotion skills add` from `media/remotion/`. The useful ones
  here are `remotion-create`, `remotion-studio` and `remotion-render`.

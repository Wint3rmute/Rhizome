# Tasks

How to work on this file:

- Read the next task from this file
- Get extra context from recently finished tasks - read the first 50 lines of
  `TASKS/FINISHED.md`
- If on `main`, switch to a new feature branch
- Implement the task, use red/green TDD
- Run tests & linters (`just test`, `just lint`, `just build`)
  until it's all working
- Once all linters/builds/tests pass, run `cargo fmt`
- Move the completed task to `FINISHED.md` and report that you're finished
- Commit using conventional commits
- Push your feature branch. **Never push directly to main**

---

## Task — Decide on the Overview stat icons (ModelStatsRow)

`web/src/components/ModelStatsRow.svelte` on the Overview page draws four
hand-written Heroicons-style SVGs. They aren't Font Awesome, so the
0.17.0 Lucide migration left them alone, but they are the last inline icons
that don't come from Lucide. Converting them to `Icon` + `builtin(...)`
would change how the Overview looks, so it needs a decision first.

**Done when:** the four icons are Lucide (or are kept on purpose, with a
comment saying why), and the Overview VRT baselines are reviewed.

---

## Task — Full-height cells: Navbar

The design system (<https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga>,
Navbar README and preview) now draws every navbar control as a full-height
cell. In the app the workspace links and the palette/settings buttons are small
padded controls in `gap-2` groups (`web/src/components/Navbar.svelte`).

1. The bar keeps `navbar-height` (48px) and its chrome edge; its left padding
   stays, the right edge has none. Items stretch (`items-stretch`) instead of
   centring.
2. Workspace links (`nav-link`): fill the bar's height, `padding: 0 14px`, no gap
   between links; hover and the current page (`aria-current`) flood the whole
   cell (sunken in light/dark; the lime block in Netrunner keeps working).
3. Palette and settings buttons: full-height cells with no outline, separated
   from each other and from the links by a `line` hairline on their left
   (`line-strong` in Netrunner); settings is a 48px square, the palette button
   keeps its icon (and shortcut hint, if shown).
4. The absolutely centred project title (`LockBadge`) and the mobile menu
   (hamburger, the `md:hidden` panel) must still work: the hamburger becomes a
   48px full-height cell too; the panel's links are unchanged.

**Done when:** the navbar matches the Navbar preview in light, dark and
Netrunner, e2e navigation tests pass, and `Navbar` stories plus page VRT
baselines are refreshed and reviewed.

---

## Task — Full-height cells: DiagnosticsBar counts

Design system DiagnosticsBar README and preview: the error and warning counts
are solid status blocks filling the strip's full height, flush with each other
and with its left edge. Today they are `badge-sm` chips inside a padded `py-2`
row (`web/src/components/DiagnosticsStatusBar.svelte`).

1. The collapsed strip's content row stretches (`items-stretch`); the left
   padding before the first block goes; blocks get `padding: 0 16px`, the
   status icon (Lucide `x` / `triangle-alert`, 14px) and their count, and no
   gap between them.
2. The clean state becomes a full-height `success-solid` block with Lucide
   `check` instead of the `✓ clean` badge.
3. The score (`ScoreBadge`) and the "no problems" hint stay text cells, centred
   vertically with `16px` side padding; the strictness select
   (`WarningLevelSelect`) stays vertically centred on the right.
4. Keep the strip's interaction model: the whole strip is the expand button
   underneath the row (`pointer-events-none` row, `pointer-events-auto` select
   hole), so the blocks must not capture clicks.

**Done when:** the strip matches the DiagnosticsBar preview in all three
themes, clicking anywhere on the strip (blocks included) still expands it,
the strictness select still works, and `DiagnosticsStatusBar` stories and page
baselines are refreshed and reviewed.

---

## Task — Full-height cells: canvas toolbars

Design system Toolbar README and preview: a canvas toolbar is a 40px bar on
`surface` with a `line` border and `shadow-overlay`, whose buttons are
full-height cells split by `line` hairlines (`line-strong` in Netrunner),
labels in Inter 13px at their written case.

1. `web/src/routes/projects/[id]/modeling/DiagramToolbar.svelte`: drop `p-2`
   and `gap-2`; the bar is 40px with `items-stretch`; every button and the
   Snap-to-Grid `join` (button + size `select`) fill its height with a hairline
   on their left (none on the first cell). An active toggle (snap on, grid
   hidden) stays a `btn-primary` cell; the select loses its border and shows
   focus as an inset 2px accent ring.
2. `web/src/routes/projects/[id]/modeling/DiagramViewport.svelte`: the viewer's
   floating toolbar (Fit, Reset, zoom %) follows the same design instead of the
   rounded, blurred pill: square, opaque `surface`, full-height cells, the zoom
   percentage a mono text cell; replace the `⛶` / `↺` glyphs with Lucide icons
   (`scan`, `rotate-ccw`) next to their labels.
3. Put the shared rules once in `app.css` under the existing `.toolbar`
   section, not per call site.

**Done when:** both toolbars match the Toolbar preview in all three themes,
the toolbar e2e tests pass, and the `DiagramToolbar` stories and Modeling /
viewer baselines are refreshed and reviewed.

---

## Task - clean up assets/media/logo/videos generation pipeline

Brainstorm, but in general I want to migrate everything except SVG generation into Remotion.

---

## Task — Bump Playwright to 1.65

`@playwright/test` and `playwright` are at 1.64.1. The Nix-provided browsers
(`pkgs.playwright-driver.browsers`) must match the npm version, and
`nix/tasks.nix` (`test-e2e`) fails fast on a mismatch. Bumping npm alone breaks
e2e and VRT.

**Status (2026-11-29): blocked on nixpkgs.** Both `nixos-unstable` and `master`
still package `playwright-driver` 1.64.1 (browsers: Chromium revision 1248),
while npm `playwright` 1.65.1 expects Chromium revision 1255, so bumping npm now
fails the browser-match check in `test-e2e`. Re-check by reading
`pkgs/development/web/playwright/driver.nix` on `nixos-unstable`. Note that
`nix flake update nixpkgs` cannot run in the Claude cloud sandbox (the `github:`
fetcher is blocked there); run it locally or in CI.

1. Check whether the nixpkgs revision in `flake.lock` ships `playwright-driver`
   1.65; if not, update the flake input (check `just` recipes still build) or
   wait for nixpkgs.
2. Bump `@playwright/test` and `playwright` to the same 1.65.x.
3. Run e2e and VRT; browser upgrades can shift screenshots, so review every
   diff before accepting baselines.

**Done when:** `nix run .#test-e2e` (part of `just test`) passes the browser-match check, and `just vrt`
shows only reviewed, intended changes (or none).

---

## Task — Bump TypeScript to 7 and @types/node to 26

`typescript` 6.0.3 → 7.0.x (the native compiler) and `@types/node` 24 → 26.
Likeliest to need code changes, so do it last.

1. Check `svelte-check`, `typescript-eslint`, Vite and Vitest support TS 7 (peer
   ranges); if any lags, record it and wait.
2. Bump, fix new type errors with real fixes (no blanket `any` or suppressions).
3. Align `@types/node` with the Node version CI and the Nix `nodejs` actually
   use rather than just taking latest.

**Done when:** `just lint` (incl. type checks), `just test` and `just build` pass.

---

## Task — Lift the Svelte pin once the tour teardown overflow is fixed upstream

`svelte` is pinned to exactly `5.58.0` in `web/package.json`. From 5.58.1 on
(5.59.2 is the latest checked) the real app overflows the call stack in
`destroy_effect` while tearing down the zag tour machine (`useMachine` in
`@zag-js/svelte`, which builds its state with `$effect.root` + `$derived`), so
the tour never opens and ~25 e2e specs fail on their dialog wait. The Storybook
tests do not catch it. 5.58.1 is a large rewrite of the reactivity internals.

1. Retest with each new `svelte` release and each new `@zag-js/svelte` release:
   `e2e/tour.spec.ts` is the quickest signal (it fails when the tour does not
   open).
2. If it is still broken, build a minimal reproduction (`useMachine` from
   `@zag-js/svelte` in a component that mounts and unmounts) and report it
   upstream to Svelte and zag.
3. Once a release works, replace the exact pin with a caret range.

**Done when:** `svelte` is a caret range at the latest 5.x, and
`nix run .#test-e2e` (part of `just test`) passes.

---


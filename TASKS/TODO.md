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

## Task — Design 0.17.0, stage 1: theme, fonts and square corners

First of four stages implementing the Rhizome 0.17.0 design system:
<https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga>. Read its README (brand
book) and its "0.17.0 rollout" section first: the system is the source of
truth, and breaking changes are fine. Each stage is its own PR, merged before
the next one starts.

1. `web/src/app.css`: replace daisyUI's stock themes with two custom themes,
   still named `light` and `dark`, filled from the brand book's "Implementing it
   in the app" table. Add the tokens daisyUI has no slot for (`muted`, `sunken`,
   `line-strong`, `inverse-ink`, the `*-tint` / `*-solid` tokens, `on-status`,
   the seven model colours, `syntax-string`, `syntax-number`) as custom
   properties in the same blocks.
2. `web/src/theme.ts` `chromeColorFor`: `#f7f7f7` light, `#0a0a0a` dark (the
   `bg` token). Update its test.
3. Self-host Inter (variable + italic) and JetBrains Mono (variable) via npm
   packages pinned in `web/package-lock.json` (e.g. `@fontsource-variable/*`);
   point Tailwind's `--font-sans` / `--font-mono` at them.
4. daisyUI `--radius-field`, `--radius-selector`, `--radius-box` all `0`;
   `--border: 1px`; `--depth: 0`; `--noise: 0`.
5. Replace hard-coded colours that bypass the theme (e.g. the command palette's
   `bg-black/60` scrim) with tokens.

**Done when:** every page renders on the new grounds, ink and fonts in both
themes, nothing reads a removed daisyUI colour, and the VRT baselines are
regenerated (`just vrt`, every diff reviewed, `just vrt-accept`).

---

## Task — Design 0.17.0, stage 2: buttons, status, fields and toasts

Stage 2 of the 0.17.0 design system
(<https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga>, "0.17.0 rollout"). Needs
stage 1 merged.

1. Restyle `.btn` and `.badge` once in `app.css` (not per call site), per the
   Button and Status READMEs: square, mono uppercase labels, a 1.5px ink outline
   by default, solid primary / inverse / danger, hover inverting to `inverse`, a
   1px press nudge (off under reduced motion); status blocks as solid `*-solid`
   fills with near-black `on-status` text, plus the quiet tinted variant for
   dense matrices.
2. Map call sites: `btn-error` → danger; `badge-success/warning/error` → status
   blocks; the diagnostics bar's `badge-outline badge-info` score → mono tabular
   text (`SCORE 84%`).
3. Fields per the Field README: square inputs and selects on `sunken`, square
   toggle, 2px checkboxes.
4. Toasts (`ToastContainer.svelte`, `ToastState.svelte.ts`) per the Toast
   README: the four levels map to the four status marks (info = ink outline);
   warnings and errors stay until dismissed.

**Done when:** no rounded or soft-filled button or badge remains, e2e tests
pass, and the VRT baselines are refreshed and reviewed.

---

## Task — Design 0.17.0, stage 3: model palette, Lucide icons, diagram, code editor

Stage 3 of the 0.17.0 design system
(<https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga>, "0.17.0 rollout"). Needs
stage 2 merged. Breaking change: no aliases for old names.

Core:

1. `color` becomes the closed set `blue teal green amber red violet magenta`.
   Anything else (the old `primary secondary accent success warning error info`,
   hex values, CSS names) is a blocking error with a new `E`-code (next free one
   in `SPEC/diagnostics.md`) whose message lists the seven names. Validate in
   `crates/rhizome-core/src/resolve.rs` and in the component update patch in
   `mutation.rs`; update the tests that use `"warning"` / `"#00ff00"`; assert
   the exact code.
2. `SPEC.md` §2.3: `color` row → the seven names; `icon` row → Lucide icon name.
3. Migrate `examples/` (21 colour values in `drone`, `apollo-11`,
   `weather-service`) and rewrite every `icon = "…"` using the design system's
   `assets/Icons/fa-to-lucide.json`.

Frontend:

4. `web/src/routes/projects/[id]/modeling/visuals.ts`: `COLOR_OPTIONS` → the
   seven names, rendered from the model-palette tokens.
5. Canvas per the CanvasNode README: hairline square parts with an icon cell,
   mono name + uppercase meta, square port pins, dashed orthogonal connections
   with square mono protocol labels, nested-frame `accent` selection, system
   frames with corner ticks, the two-level grid.
6. Replace `@fortawesome/free-solid-svg-icons` with Lucide (≥ 1.72.0):
   `web/src/iconHelper.ts` (+ test) is the only importer; the icon picker
   (`IconAutocompleteInput.svelte`) searches Lucide names and `tags.json`
   keywords; stroke widths per the brand book; unknown names render `package`
   and the inspector marks the field.
7. Monaco theme (`MonacoEditor.svelte`) per the CodeEditor README's table.

**Done when:** the new diagnostic is tested with its exact code, every example
compiles clean, Font Awesome is gone from `web/package.json`, the canvas matches
the CanvasNode preview in both themes, and VRT baselines are refreshed.

---

## Task — Design 0.17.0, stage 4: remaining components

Stage 4 of the 0.17.0 design system
(<https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga>, "0.17.0 rollout"). Needs
stage 3 merged.

1. Bring each to its README and preview: CommandPalette
   (`components/palette/`), Menu (dropdown and right-click menus), Tooltip, Tour
   (`OnboardingTour.svelte`, `tour/`), Tree (`Tree.svelte`), Pane
   (`components/modular_ui/`), Prose (`Markdown.svelte`,
   `markdownRenderer.ts`), EmptyState, Progress, Navbar, DiagnosticsBar,
   Accordion, Card, DataTable, Tabs, Modal (`SettingsModal.svelte`,
   `ExamplePickerModal.svelte`). Apply the brand book's Motion rules.
2. Re-capture brand screenshots: `just logo-social-shots`, then `just assets`.
3. Remove leftovers: unused daisyUI classes and callers of `css_var_to_hex.ts`
   that read removed variables.

**Done when:** every component in the design system has its counterpart in the
app, and VRT baselines are refreshed and reviewed.

---

## Task — Design 0.17.0, stage 5 (optional): Marathon theme

Optional stage 5 of the 0.17.0 design system
(<https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga>, "0.17.0 rollout" and the
brand book's "Marathon theme" section). Needs stage 4 merged. Adds an opt-in
third theme, `marathon`, next to `light` and `dark`: acid lime and electric
ultramarine on black, uppercase Archivo titles, hard offset shadows and the
Motifs component's markers.

1. `web/src/app.css`: add a third daisyUI theme `marathon` from the `marathon`
   values in the design system's `tokens.json` (`--color-secondary` →
   `electric`, `--color-neutral` → `chrome`), including the five tokens light and
   dark map onto existing colours (`chrome`, `on-chrome`, `electric`,
   `on-electric`, `accent-fill-edge`).
2. Copy the `[data-theme="marathon"]` block from the design system's
   `components/bundle.css` into `app.css` as-is; light and dark must not change.
3. Self-host Archivo (`@fontsource-variable/archivo`, its "standard" files carry
   the weight and width axes) and Silkscreen (`@fontsource/silkscreen`), pinned
   in `web/package-lock.json`.
4. `web/src/theme.ts`: `ThemeSelection` gains `"marathon"`, never chosen by
   `"auto"`; `chromeColorFor` returns `#0a0a0a` for it. Update its tests.
5. Add a Marathon option to the theme picker in Settings, and the destructive
   modals' hazard band (hidden outside Marathon).

**Done when:** Marathon can be selected and persists across reloads, light and
dark VRT baselines are unchanged, and Marathon baselines exist for the main
pages (`just vrt`, every diff reviewed, `just vrt-accept`).

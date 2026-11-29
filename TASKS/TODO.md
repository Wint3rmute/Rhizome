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

## Task — Adopt `eslint-plugin-svelte` 3.24 (`no-navigation-without-resolve`)

`eslint-plugin-svelte` 3.24 turns on `svelte/no-navigation-without-resolve`,
which flags 20 existing `goto()` / `replaceState()` calls and `href` links
(PaletteHost, BuildInfo, DiagnosticRow, LandingPage, Navbar, OnboardingTour,
CodePage, Explore, Inventory, ProtocolDetailPane, ConnectionInspector,
ModelingPage). The plugin is held at 3.23 until this is decided.

1. Decide: wrap navigation in `resolve()` from `$app/paths` (preferred, matches
   the rule's intent), or disable the rule with a written reason in
   `eslint.config.js`. AGENTS.md says warnings are fixed, not suppressed, unless
   there is a strong reason.
2. If wrapping: check the app's base path handling (static adapter, book embed,
   Storybook) so links and `goto` targets are unchanged at runtime; the e2e
   specs assert on URLs.
3. Bump the plugin to the latest 3.x.

**Done when:** `just lint` is clean with the new plugin, and `just test`,
`nix run .#test-e2e` (part of `just test`) and `just vrt` pass with no behaviour or screenshot changes.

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

## Task — Bump Prettier (and prettier-plugin-svelte 4)

`prettier` 3.9.10 → 3.10.x and `prettier-plugin-svelte` 3.5.2 → 4.x (major).
Both can reformat files, and CI's lint fails on unformatted files.

1. Bump `prettier` first, run `just format`, and commit any reformatting
   separately from the dependency change.
2. Bump `prettier-plugin-svelte` to 4.x (check its Prettier/Svelte peer ranges
   and changelog); run `just format` and review the reformatting.

**Done when:** `just format` leaves the tree clean, and `just lint`,
`just test` and `just build` pass.

---

## Task — Bump monaco-editor to 0.58

`monaco-editor` 0.55.1 → 0.58 (0.x, so every minor can break). It powers the
Code page and the diagnostics line jump.

1. Read the 0.56–0.58 breaking-change notes; check the worker/loader setup in
   `web/` and the vite config still bundle it.
2. Bump and exercise the Code page by hand and via the e2e specs that use
   Monaco (command-palette file open, `diagnostic-location.spec.ts`, code layout).
3. Check VRT for any editor styling change.

**Done when:** `just test`, `nix run .#test-e2e` (part of `just test`), `just build` and `just vrt` pass and
the Code page loads, edits and jumps to a diagnostic line as before.

---

## Task — Bump marked to 18

`marked` 14.0.0 → 18.x (four majors; 14.1.4 is the in-range latest). It renders
Markdown in the app and possibly the book embed.

1. Find every `marked` call site; read the 15–18 migration notes (option
   renames, async/sync API, extensions, removed options).
2. Bump and fix call sites; add or extend unit tests so the rendered HTML for
   the Markdown we actually use is asserted.
3. Check VRT for rendering differences.

**Done when:** `just test`, `just lint`, `just build` and `just vrt` pass and
rendered Markdown is unchanged (or changes are reviewed and intended).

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

## Task — Bump @sveltejs/adapter-auto to 9

`@sveltejs/adapter-auto` 8.0.1 → 9.0.0 (major). Check what the app actually
deploys with (`web/sveltekit.config.ts`, `fly.toml`, the Docker build) and
whether `adapter-auto` is even needed or should be replaced by the concrete
adapter in use.

1. Read the 9.0 release notes and the adapter configuration.
2. Bump (or swap) and confirm the production build output is unchanged.

**Done when:** `just build` produces the same web output as before and the
Docker/fly build still works.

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

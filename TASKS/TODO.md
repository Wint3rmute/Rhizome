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

## Task - Rename component definitions from the Inventory page

Definitions still have no UI rename: `rename_component` (bare label → new label, every `source` rewritten) is reachable only via MCP or the Code page, while instances rename from the Modeling Node Inspector (`rename_instance`). The #676 description filed Inventory label editing as the follow-up — this is it.

- Where: Inventory definition detail header (`selectedDefinition.label` in `web/src/routes/projects/[id]/inventory/Inventory.svelte`), following the Modeling inspector pattern (input, Enter/blur commits, Escape reverts, disabled when read-only). Reuse the inline-error pattern from the Connection Inspector (`connectionNameProblem`): empty, `/`-containing, and taken names are E000; unknown/unchanged is idle.
- Op: one `runModelLayoutTransaction` with `{ kind: "rename_component", path: oldLabel, newLabel }` so the open view re-keys bare definition nodes from `componentRenames`, other view files rewrite via `rename_components_in_views`, and undo restores everything. After apply, navigate the selected label to the new label (today `selectedLabel` addresses definitions by label).
- Docs: `docs/<label>.md` follows the definition. Rename the docs file alongside when it exists (VFS rename in the same gesture); when absent, do nothing (W018 will warn on the new label as usual).
- Tests: red→green unit/story coverage for the validation states, plus e2e through the real page (HCL `source`s re-pointed, bare view nodes re-keyed, docs file moved, undo restores). VRT only if the header looks change.

**Done when:** `just test`, `just lint`, `just build` pass; VRT baselines reviewed and accepted if touched.

---

## Task - Rework `overview` page

While the modeling/ page shines in the web app, the `overview` page hasn't seen
any meaningful changes since months. I want to turn this page into a real
overview of what is happening in the project. What I'm thinking:

- Multi-column layout instead of rows
- A large window containing a read-only "system model gallery", which cycles through defined views in cinematic mode, with buttons to navigate manually and a "open view" button which navigates to modeling/
- Unstructured list of all defined components is replaced with an expandable tree of defined components
- If you have any other ideas to make this look better, lemme know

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

## Task - Test Humanizer on docs

https://www.skills.sh/blader/humanizer

## Task - Test impeccable on UI

https://impeccable.style

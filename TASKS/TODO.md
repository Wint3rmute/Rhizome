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

# Task: 0008.5 — Keep Flows in step with renames and deletions

Flow steps name three things:
- a view, by label (`view = "quadcopter"`);
- instances, by key (`system/a/b`);
- connections, by `scope/label`.

Today a rename in Modeling or Inventory goes through `followRenames`
(`modeling/renames.ts`). It rewrites every `views/*.hcl` and doc file with
`apply_renames_to_views` (rhizome-core `mutation/rename.rs`), and keeps the old
text so `unfollowRenames` can put it back on undo. `flows/*.hcl` is not part
of that loop, so after a rename a step's highlight shows up as missing in the
player. Renaming or deleting a view in Modeling's diagram list breaks
`view =` the same way.

- In rhizome-core, add `apply_renames_to_flows(hcl, renames)` next to
  `apply_renames_to_views`, and expose it through WASM. It applies the same
  `RenameEffect`s to step `instances` and `connections`, and returns `None`
  when nothing changed. Unit-test instance, reparent and connection renames,
  plus a Flow file with comments.
- Have `followRenames`/`unfollowRenames` cover `flows/*.hcl` too, so one undo
  reverts the model, the views and the Flows together.
- Renaming a view rewrites `view =` in every step that names it, in the same
  undoable edit.
- Before deleting a view, the confirmation dialog lists the Flows and steps
  that use it (Flow name, step title). The delete stays allowed. The player
  already shows those steps with a placeholder.
- Deleting an instance or connection (Modeling, Inventory, MCP) lists the
  steps that highlight it in the same way. The delete leaves the reference in
  the Flow file, so the step shows it as missing and the editor can remove it.
  One shared helper finds the steps that use a view, instance or connection,
  for both dialogs.
- e2e: rename `drone-control` and the `quadcopter` view in the drone example,
  play `mission-signal-check` with no missing targets, undo, and check that
  the Flow file is byte-for-byte what it was.

# Task: 0008.6 — Flow editor

Follow "Creating a Flow" in `book/src/proposals/0008-flows.md`. Needs 0008.4
and 0008.5.

Routes:
- `flows`: the list (exists). Add **New Flow** (name plus first view; with no
  views, offer to create one in Modeling) and an **Edit** link on each card.
- `flows/<flow>/play/<step>`: the player. Move it from `flows/<flow>/<step>`,
  and redirect old step links.
- `flows/<flow>/edit`: the editor.

Saving: every edit swaps the whole `flows/<flow>.hcl` file. Build the Flow in
the editor and get canonical HCL from a new rhizome-core function (via WASM),
which keeps step order and Markdown and skips defaults. Each edit is one
`Transaction` on the shared history whose `do` writes the new text and whose
`undo` writes the old. Comments inside a Flow file may be lost on the first
edit. Say so in the Flows docs.

Editor:
- Left pane: the ordered steps (reorder by drag and by keyboard), then the
  current step's title, view picker and Markdown description.
- Canvas: the step's view, rendered read-only like the player, with layout,
  filters and annotations unchanged. Clicking an instance or connection
  toggles its highlight. **Clear highlights** shows the whole view.
- **Add step** inserts after the current step with the same view and empty
  text and highlights. Steps can be duplicated (the copy gets a fresh label)
  and deleted. Changing one step's view leaves the others alone.
- **Preview** opens the player at the current step, and Exit returns to the
  editor.
- Step labels: a new step gets a label made from its title (or `step-<n>`),
  made unique within the Flow. Editing the title later keeps the label, so
  step links stay valid.
- The Flow itself: rename its display name, and delete it (with a
  confirmation) from the editor or the list. Its label, file name and links
  stay as created.
- Editing follows the view editor's rules in database mode: Viewers get the
  read-only editor, and a write refused for a lock goes through the same
  lock-loss path as Modeling.
- Broken references are fixable: a missing target is listed on its step with
  a remove button, and a missing view shows the placeholder plus the view
  picker.
- Pinned revisions and baselines open the editor read-only, with no edits.
- e2e: create a Flow, add, reorder and delete steps, toggle highlights, undo
  and redo, reload, and check the saved file and the played order. Check that
  the views stay byte-for-byte unchanged.

Not in scope yet: MCP tools for Flows.

# Task: Remove duplication in the threads/comments code

Follow-up of the threads/comments review (`TASKS/FINISHED.md`). Behaviour stays
as it is; group what is repeated and keep the existing tests green, adding unit
tests where a helper becomes shared.

Server (`crates/rhizome-server`):

- `database/threads.rs`: the `ThreadRow` SELECT is written twice (`find_thread`,
  `list_threads`); load threads and comments through one function that takes an
  optional thread id.
- The "find thread, else `no_thread`" lookup and the re-read after commit repeat
  in six methods; make one helper.
- Every mutation repeats: check access, begin, write, record the event, notify,
  commit. Give it one helper so no mutation can forget the event or the
  notifications.
- Anchor columns (`node, fx, fy, system, connection`) are flattened in
  `start_thread` and `set_anchor` and rebuilt in `ThreadRow::anchor` and
  `AnchorRow`. Add `Anchor::columns` and `Anchor::from_columns` next to `kind`
  and `position` in `threads.rs`.
- `threads_api.rs`: the `json_body` match is repeated six times and path
  parsing mixes `address_of` and `ProjectAddress::new`. Use one extractor for
  each.
- `Store::cursors` returns an `Option` that is always `Some` in database mode.
- `recipients` runs one access query per recipient (`can_read`); read the
  project's readers once.

Web (`web/src`):

- The node-key rule (strip a leading `/`) exists once in Rust and three times in
  TypeScript (`threads.ts` twice, `ThreadPinsLayer.svelte`); the view label
  from a path exists as `view_label` and `viewLabelOf`. Keep one copy of each
  per language and test them against the same cases.
- Two "new thread" UIs: the form in `ThreadsPanel.svelte` and the dialog in
  `NewThread.svelte`. Keep one.
- Resolving is implemented in `ThreadPin.toggleResolved` and
  `ThreadView.toggleResolved` with different error handling. Share it.
- Components mix a passed-in `store` with the global `projectThreads`
  (`ThreadPin`, `NewThread`, `ThreadsUi`), and `ProjectThreadsPage` makes its
  own copy of the list. Give one project one store, passed down or provided
  through context.
- `ThreadsPanel.svelte`'s header comment says "Modeling and Modeling".

Out of scope: limits on field sizes and thread counts, the 403 vs 404 on moving
a missing thread, and the guest-comment rule that the UI and server state
separately. Scope those on their own.

# Task: Thorough architectural review of the "flows" system

As in title, recenrly added major feature was the possibility to model processes using "Flows", see proposal 0008. This affected both frontend and backend, some a
thorough review is in order. Focus on idiomatic Rust/Typescript architecture,
locate code which is duplicated and could be grouped together. Search for
security flaws or other logical inconsistencies.


# Task: Debug flakiness of "modeling keeps the open view in the URL path"

This test has been marked as flaky in CICD:

> e2e/view-url-paths.spec.ts:30:1 › modeling keeps the open view in the URL path

Investigate, make it not flaky.

# Task: Viewing project revisions only works on the overview page

When I open project's past revision, I am taken to the overview page with a
nice readable top-bar telling me i'm browsing history. When I change the subpage
(e.g. to to modeling/), the top-bar disappears and I'm immediately transported
to the latest version. This is not good design.

When asked about this task, see how the current code works and suggest a more
polished workflow.

---

## Task — Bump Playwright to 1.65

`@playwright/test` and `playwright` are at 1.64.1 (in `web/package.json`, and
`@playwright/test` again in `media/package.json` for the video tutorials). The Nix-provided browsers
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

## Task — 0007.9 Login providers and the admin page

Proposal 0007, sections "Login providers" and "A default deployment that just
works".

1. Instance settings stored in the database and edited on an admin page:
   guests on or off, default visibility, who may create groups, embed links,
   login providers. User management (deactivate, reactivate, admin flag).
2. Passwords (argon2id), with invite and reset links an admin copies by hand.
3. OIDC through the `openidconnect` crate (authorization code with PKCE,
   issuer discovery, allowed email domains, optional groups claim mapping).
4. GitHub OAuth.
5. The proxy header provider, trusted only from configured proxy addresses.
6. Guests can claim their account by linking a login.

**Done when:** an admin can switch from the open default to password, OIDC,
GitHub or proxy logins without a redeploy, and `just test`, `just lint` and
`just build` pass.

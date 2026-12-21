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

# Task: Flows review, part 1: group the duplicated code

From the Flows architecture review (`/mnt/project-files/flows-review/report.md`,
section "Duplication to group"). Behaviour must not change. The point of this
task is less code, so **measure it**:

- Before the first commit, count the source lines (non-blank, non-comment)
  of every file you will touch, e.g. `nix run nixpkgs#tokei -- <paths>`, and
  note the number.
- After each commit, count again. Put the net change per point and the total
  (Rust and TypeScript separately, tests counted apart from production code)
  in the commit body, in the PR description and in the `FINISHED.md` entry.
  A point that does not reduce the total needs a reason in its commit body, or
  should be dropped.
- At least one commit per point below, each green on its own (`just test`,
  `just lint`). Points already fixed by earlier PRs are not listed.

Rust:

1. **One connection address.** `Model::connection_ref` (used by
   `removed_flow_targets`) and `connection_paths` in `mutation/rename.rs` both
   build `scope/label`. Make it one `Model` method that both use, so a rename
   and a delete cannot disagree on what a step names.
2. **One `within`.** The "key is or lies inside ancestor" rule is in
   `flow_refs.rs`, inlined in `move_effects` (`rename.rs`) and again in TS
   (`flowRefs.ts`). One public core function; TS gets it through WASM or
   drops its copy.
3. **A `flow` module.** Move `parse_flow`, the `Raw*` structs, `FlowParseError`
   and the Flow serializer out of `serialize.rs` (they borrow `view_attrs` and
   `block_line` from the view parser), with `flow_refs.rs` and `flow_validate.rs`
   next to them. AGENTS.md wants parsing, resolution and validation in
   separate modules.
4. **One rename follow-up.** `storage::renamed_files` (server) and
   `followRenames` in `modeling/renames.ts` (web) both loop over views and
   Flows and call `apply_renames_to_views` / `apply_renames_to_flows`. Add a
   core `follow_renames(files, renames)`, expose it through WASM, and call it
   from both.
5. **`removed_flow_targets` is quadratic** (`Vec::contains` inside a filter).
   Use a `HashSet`.

TypeScript:

6. **One reader of Flow files.** `flowFiles` (`flowRefs.ts`), the Flow loop in
   `modeling/renames.ts` and `ProjectModel.flows` each walk `flows/`;
   `FLOWS_DIR` is declared twice. One `flowSources(fs)` next to `flowIdOfPath`
   in `vfs/compile.ts`.
7. **One delete-target algorithm.** The web predicts targets before a delete
   (`componentDeleteTargets`), the MCP diffs models after it
   (`removed_flow_targets`). Use the core one on both sides.
8. **One `isTypingTarget`.** `flows/playback.ts` has a weaker copy of
   `shortcuts/registry.ts`. Use the shared one (which also lets `playback.ts`
   stay free of DOM code).
9. **One name for the two kinds.** Rust `FlowRefKind::{Instance, Connection}`,
   TS `HighlightKind = "instances" | "connections"` and
   `ResolvedX.kind = "instance" | "connection"`; `FlowHighlightPane` maps
   between them (`kindOf`, `isOn`). Pick one and map to the HCL list name in
   one place.
10. **Address rules live in core.** `connectionRef`, `belongsTo` and
    `inSystemOf` in `playback.ts` rebuild what core owns; have `ModelJS` return
    the connection addresses. Likewise one `displayName` rule (Rust and TS
    differ by a trim).
11. **Resolve a step once.** `projectionContext` is built twice per step
    (`resolveStep`, `buildFlowScene`) and `buildFlowScene` calls
    `model.keys.indexOf` in a loop. Build the context once, use
    `componentKeyIndex`; `viewLayoutsOf` should use `isViewSource` instead of
    `startsWith("views/")`.

---

# Task: Flows review, part 2: Rust and TypeScript idioms

From the Flows architecture review (`/mnt/project-files/flows-review/report.md`,
section "Rust and TypeScript idioms"). Behaviour must not change. At least one
commit per point, each green on its own (`just test`, `just lint`, `just
build`). Do part 1 first; it moves some of this code.

1. **Generate the WASM types.** The hand-written `FlowDefinition`,
   `FlowStep` and `FlowHighlight` in `rhizome_wasm_wrapper.ts` declare
   `full_name?`, `view?` and `steps?` as optional, while Rust always sends `""`
   and `[]`, hence the `?? ""` / `?? []` checks through the editor. Generate
   the types from Rust (`tsify` or `ts-rs`) and delete the defensive code the
   exact types make unnecessary. Report the lines removed.
2. **`FlowStep.view` says what it means.** An empty `String` is both "no
   view" and "a view named empty". Make it an `Option<String>` (or keep the
   string and drop the ambiguity in the TS), with E025 and the player showing
   the same thing.
3. **Split `FlowWorkspace.svelte`** (about 1,150 lines: routing, playback,
   editing, the edit queue, camera timing, threads, doc popups, styles) into a
   playback controller (`index`, `go`, `resolved`, `framed`) and an edit
   controller (`commit`, the queue, `patchStep`, ...) as `.svelte.ts` classes,
   like `ThreadsUi`. The component only lays them out.
4. **Do not style the canvas through its internals.** The highlight animation
   CSS in `FlowWorkspace.svelte` targets `DiagramSceneView` markup with
   attribute selectors (`path[stroke="var(--accent)"]`). Have the scene
   expose a class (for example `diagram-edge--highlighted`) and style that;
   the VRT must not change.
5. **`commit()` returns its result.** It mutates `info.stepAfter` from inside
   the edit closure to pass a result out. Return `{ flow, stepAfter }` from the
   edit instead, so replaying the edit is safe.

---

# Task: Flows review, part 3: missing tests

From the Flows architecture review (`/mnt/project-files/flows-review/report.md`,
section "Tests missing"), as it stands after the diagnostics and the
id-from-filename PRs. Red/green: each test must fail without the fix it
covers where there is one. At least one commit per point.

1. **A view renamed or deleted outside the app is reported.** Renaming a view
   file in the Code editor, by import or through MCP `create_file` /
   `edit_file` leaves steps pointing at nothing; E025 must report it on the
   next compile. Needs the server to compile Flow files first (today
   `is_project_source` leaves `flows/` out of the database and storage
   compiles); add that, check what it does to Flow writes (an error must not
   make the editor's save fail), then test it end to end (core, MCP, e2e).
2. **Rename and delete agree on a connection's address.** One test feeds
   `connection_paths` (rename) and `connection_ref` (delete) the same model,
   with connections in a system, a component and a reused definition, and
   asserts the same `scope/label`. After part 1 point 1 it tests the one method.
3. **Visibility rules match the player.** `flow_validate`'s W027 and the TS
   projection resolver implement the same rules twice. Run both over the drone
   example (every view and step) and a seeded projected, hidden and delegation
   case, and assert the same shown/hidden answer for each highlight.
4. **View label collisions.** Two files under `views/` labeled alike overwrite
   each other in `viewLayoutsOf`, and `threadThenHref` builds the Modeling link
   from the label, which is wrong for a nested view. Add tests that pin down
   the current behaviour, then decide with the owner whether steps should name
   a view by path (this is a design question, not part of the test work).
5. **A Flow description cannot load remote content.** Flow descriptions use
   the same Markdown renderer as comments; a `![](https://…)` must render no
   remote request (see the threads review, point 3). A Vitest case on
   `renderMarkdown` and an e2e check on the player.

---

# Task: Viewing project revisions only works on the overview page

When I open project's past revision, I am taken to the overview page with a
nice readable top-bar telling me i'm browsing history. When I change the subpage
(e.g. to to modeling/), the top-bar disappears and I'm immediately transported
to the latest version. This is not good design.

When asked about this task, see how the current code works and suggest a more
polished workflow.

---

# Task: Live sync 1: the server's push channel

Friends testing multiplayer saw the editor's changes (and new comments) reach
other tabs only after a delay of up to 4 s, because watchers poll
`GET …/state` every 4 s (`LOCK_POLL_MS` in `web/src/collab/projectLock.svelte.ts`).
This task and the next ones replace the polling with a WebSocket that pushes
changes. It is a server-side rework, so there is no proposal. The review with
the reasoning is in `/mnt/project-files/live-sync/review.md`. Decisions made:
WebSocket (not SSE), `GET /state` is removed with no polling fallback, folder
mode watches the data folder with `notify`, presence comes later as its own
task.

This task adds the server half only. No client uses it yet.

1. **`GET /api/live`**, one socket per tab, behind axum's `ws` feature. Reads
   and writes stay on REST. The socket carries server-to-client notices plus
   these client messages: `hello {tab, name}` (browsers cannot send the
   `x-rhizome-tab`/`x-rhizome-name` headers on a WebSocket), `subscribe
   {project}`, `unsubscribe {project}`, and pings.
2. **Auth.** The upgrade goes through `sessions::layer` like other reads.
   Browsers cannot send `x-rhizome-csrf` either, so reject an upgrade whose
   `Origin` is not the server's own (cross-site WebSocket hijacking).
   `subscribe` checks read access like `GET …/files` does.
3. **State, not events.** Every `subscribe` first gets a `state` snapshot:
   version, lock (`lockedBy`, `lockedByYou`, `expiresAt`), role, the
   `threads`/`activity` cursors and the canonical `id`, which is today's
   `/state` body. Later notices carry the new current value of what changed:
   `saved {version, revision, by}` (`by` = the writer's tab, so it can ignore
   its own echo), `lock`, `moved {to}`, `deleted`, and
   `access {role | removed}`. When access is gone, end that subscription. A
   lagging receiver (`broadcast::error::RecvError::Lagged`) gets a fresh
   `state` instead of the notices it missed.
4. **A `Hub` in `AppState`:** one `tokio::sync::broadcast` channel per
   subscribed project, created on the first subscribe and dropped with the
   last. Notices are broadcast once, and each socket task fills in the
   per-viewer fields (`lockedByYou`, role) itself, as `lock_fields` does.
5. **Publish from a `Store` decorator.** HTTP handlers and MCP tools share
   `Arc<dyn Store>` (`app_with_store`), so a `NotifyingStore` wrapping it
   catches saves, renames, deletes, restores and membership/visibility
   changes from every client. Publish only after the call returns `Ok`.
6. **Lock lapses are announced.** `locks.rs` prunes lapsed locks only when
   they are read. Add a sweeper (a 1 s tick, or a timer per lock) that prunes
   them and publishes `lock`. Acquire and release publish directly.
7. **Operations.** Ping every 25 s. Leave `/api/live` out of the request
   duration histogram in `metrics::track_metrics`, and add a gauge of open
   sockets.

Tests: hub, decorator and sweeper as unit tests; the socket itself over a real
listener on port 0 with `tokio-tungstenite` (`tower::oneshot` cannot finish an
upgrade). Cover a foreign `Origin` refused, a Viewer's personalised `lock`, a
removed member's subscription ending, and an MCP edit reaching a subscriber.

**Done when:** a subscriber gets `saved` within one round trip of a web or
MCP save, `lock` when a lock is taken, released or lapses, and `just test`,
`just lint` and `just build` pass.

---

# Task: Live sync 2: the web app follows the socket and `GET /state` goes

Needs Live sync 1. Swap the transport in `projectLock.svelte.ts`, keeping its
public fields (`version`, `lockedBy`, `lockedByYou`, `lockExpiresAt`, `role`,
`threadsCursor`, `activityCursor`, `movedTo`). Every follower
(`ModelingPage`, `CodePage`, `Inventory`, `DetailPane`, `FlowWorkspace`,
`threadsUi`, the project `+layout.svelte`) reads those fields and should need
no change beyond the points below.

1. **One socket per tab**, opened by the first project layout and kept across
   project switches (`subscribe`/`unsubscribe`, no reconnect). Inject the
   socket the way `LockFetch` is injected today, so unit tests use a fake.
2. **Reconnect** with exponential backoff plus jitter (a deploy or Fly
   restart drops every socket at once). Each reconnect resubscribes and the
   `state` snapshot catches the tab up. No polling fallback.
3. **Hidden tabs** close the socket after 5 minutes hidden and reconnect on
   `visibilitychange`, so a forgotten tab does not keep the Fly machine awake.
4. **`pollSeq` is gone, and so is its retry.** Today a busy follower (drag,
   modal, auto-layout) skips a reload and the next poll retries it. With push
   there is no next poll, so each follower must retry when its busy state
   clears.
5. **Deletion and moves** come from the `deleted` and `moved` notices. The
   layout's "version went null" check goes.
6. **The holder's echo:** ignore a `saved` whose `by` is this tab, also right
   after the lock was released.
7. **Drop `GET /state`** (route, handler, tests, `netActivity.ts` rule,
   `fakeFolderServer.ts`). Its other caller, `serverStore.projectVersion`
   before every save, goes too: take `base_revision` from the `version` that
   `POST /lock` and the previous `PUT /files` already return (saves run one
   at a time through `enqueue`). That also removes one round trip per save.

e2e: two browser contexts on one project. An edit in the editor's context
shows in the other within 1 s. Lock taken and released flips the other's
badge without waiting. Deleting the project sends the other to the project
list.

**Done when:** no request to `/state` is left anywhere, the e2e above passes,
and `just test`, `just lint` and `just build` pass.

---

# Task: Live sync 3: connection status in the network activity indicator

Needs Live sync 2. `NetActivityIndicator` (in the bottom bar,
`DiagnosticsStatusBar.svelte`) shows tracked REST requests (`netActivity.ts`)
and "Project saved" when idle. It should also show the live connection, with a
details popup like `LockBadge`'s.

1. **Socket state** in the bar: connected, connecting, reconnecting (attempt
   count, next retry) and disconnected. Connected and idle stays as quiet as
   "Project saved" is now. Reconnecting and disconnected are visible at a
   glance. Keep the state in a pure module next to `netActivity.ts` so unit
   tests can drive it with fake timers.
2. **A popup** (a DaisyUI dropdown, opened like `LockBadge`) with: the
   socket's state and since when, the projects it is subscribed to, when the
   last notice arrived, the reconnect attempt and next retry, a "Reconnect
   now" button, the REST requests in flight with their labels, and the last
   failed request (label, status, time).
3. Browser-only mode (no server) shows no socket state. Phones keep hiding the
   indicator below `sm`, as today.

Stories for each state (connected idle, uploading, reconnecting, disconnected,
popup open) so VRT covers the looks. e2e for the interaction: open the popup;
drop the socket and see reconnecting, then connected again; "Reconnect now"
reconnects at once.

**Done when:** the stories and e2e above pass, and `just test`, `just lint`
and `just build` pass.

---

# Task: Live sync 4: comments, activity and the inbox

Needs Live sync 2.

1. **`threads {cursor, thread}` and `activity {cursor}`** notices, published
   by the `NotifyingStore` for thread, comment and activity changes. They
   update `threadsCursor`/`activityCursor`, which the thread UI already
   follows.
2. **A per-account channel** on the same socket for `inbox {unread}`. It is
   sent on connect and whenever the count changes for that account.
   `InboxBell.svelte` drops its 60 s `setInterval` and refetches on the
   notice.

e2e: a comment posted in one context shows in the other's thread list and
bell within 1 s.

**Done when:** no polling timer is left in the threads or inbox code, the
e2e passes, and `just test`, `just lint` and `just build` pass.

---

# Task: Live sync 5: the lock lease follows the socket

Needs Live sync 2.

1. While the holder tab's socket is open, the server renews its lease. When
   the socket closes, the normal 15 s lease is the grace period for a network
   blip, and a reconnect within it keeps the lock. The 60 s idle release
   (`IDLE_TIMEOUT`) does not change: only edits reset it.
2. Remove `POST …/heartbeat` and the client's heartbeat timer
   (`LOCK_HEARTBEAT_MS`).
3. Remove `POST …/release` and the `keepalive` goodbye on `pagehide`: the
   socket closing on page unload does the same. The Unlock button needs an
   explicit release, so keep one as a socket message (or keep the REST route
   only for it, whichever is less code).
4. Update proposal 0004's timings table and `SPEC/` where they describe
   heartbeats and polling.

**Done when:** a closed tab frees the project within the lease, a 5 s network
drop keeps it, and `just test`, `just lint` and `just build` pass.

---

# Task: Live sync 6: folder mode notices outside edits

Needs Live sync 1. In folder mode the data folder can change under the server
(git pull, a text editor). Watch it with `notify`, which adds no new crate:
`notify` 9 is already in `Cargo.lock` through `rhizome-cli`, and both crates
end up in the same binary.

1. Watch only projects that have subscribers, and debounce events per
   project.
2. On an event, recompute the version (`storage::project_version`) and
   publish `saved` only when it differs from the last one published. The
   server's own writes also trigger the watcher, and this check turns them
   into no-ops.
3. A project folder removed or renamed outside the app publishes `deleted`.

**Done when:** editing a file in the data folder with another program
reaches a subscribed tab within 1 s, a server save sends exactly one `saved`,
and `just test`, `just lint` and `just build` pass.

---

# Task: Live sync 7: show who else is viewing

After Live sync 1 to 5. Presence on the socket: each subscription announces
the tab's display name, and the project bar shows who else has the project
open (avatars or initials, next to the lock badge). Scope the details with
the owner before starting: per tab or per person, whether the open view is
shown, and how guests appear.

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

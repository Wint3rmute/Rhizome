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

## Task - clean up assets/media/logo/videos generation pipeline

Brainstorm, but in general I want to migrate everything except SVG generation
into Remotion.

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

## Task - Test Humanizer on docs

https://www.skills.sh/blader/humanizer

## Task - Test impeccable on UI

https://impeccable.style

---

## Task — 0007.1 Server modes and the per-project API, in folder mode

First step of proposal 0007 (`book/src/proposals/0007-database-backend.md`).
Reshape the API and the web app against the folder store before any database
exists.

1. Put the current data dir storage behind a Rust storage trait that HTTP
   handlers and MCP tools both call. Add `rhizome web --folder <dir>`; until
   0007.2 lands it is the only server mode.
2. Add `GET /api/instance` (mode, features, login providers) and
   `GET /api/me`. Folder mode issues in-memory sessions in a cookie and keeps
   the display name chosen in the browser.
3. Make the lock holder the session instead of the username (0004's
   `user#tabId`), for HTTP and MCP.
4. Replace `GET /api/vfs` with `GET /api/projects` and
   `GET /api/projects/{namespace}/{slug}/files`; move save, rename (`PATCH`,
   no longer delete plus create), delete, state and lock routes under
   `/api/projects/{namespace}/{slug}`. Folder mode serves the `local`
   namespace only. MCP project ids become `local/<slug>`.
5. Web: routes move to `/projects/[namespace]/[project]/…` in every mode
   (`local` in browser-only and folder modes); a new server `ProjectStore`
   loads one project at a time instead of the whole-blob `VfsBackend`; the app
   reads `GET /api/instance` and treats no answer as browser-only mode.

**Done when:** browser-only and folder modes work end to end under the new
URLs, `GET /api/vfs` and `x-rhizome-user` are gone, a project rename keeps
its id on the server, and `just test`, `just lint` and `just build` pass.

---

## Task — 0007.2 Database mode with SQLite and revisions

Proposal 0007, sections "Deployment modes", "Storage" and "History".

1. Check first that `sqlx` with its SQLite driver builds into the static musl
   binary in the Nix build.
2. Add `sqlx`, migrations in `crates/rhizome-server/migrations/` embedded
   with `sqlx::migrate!`, the committed `.sqlx/` query cache with
   `SQLX_OFFLINE=true`, a `just sqlx-prepare` task (script in
   `nix/tasks.nix`) and a CI check that fails on a stale cache.
3. Implement the storage trait on SQLite: projects, blobs keyed by SHA-256,
   revisions and their file lists. Every save is a revision; the project
   version becomes the head revision number and saves send `base_revision`.
   The lock manager gives each hold an id that revisions record.
4. `rhizome web` defaults to database mode at `<data-dir>/rhizome.db`
   (WAL, foreign keys, busy timeout); `--folder` selects folder mode. Until
   0007.3, database mode uses the `local` namespace.
5. Deleting a project becomes a soft delete with restore.

**Done when:** `rhizome web` stores projects in SQLite, every web and MCP save
adds a revision, stale saves get 409, folder mode still works, and
`just test`, `just lint` and `just build` pass.

---

## Task — 0007.3 Accounts, sessions, guests and access tokens

Proposal 0007, section "Accounts and sessions".

1. Users (handle, display name, optional email, admin, guest,
   `deactivated_at`), identities, server-side sessions (`rhizome_session`
   cookie, hashed token, 30 days sliding expiry) and the `x-rhizome-csrf`
   header on mutating requests.
2. Guests: an account is created silently on the first edit, creation or
   comment of a visitor without a session.
3. User namespaces: projects are created in the creator's namespace and
   served at `/projects/<handle>/<slug>`; reserved handles (`local`, `new`,
   `settings`, `admin`).
4. Personal access tokens (`rhz_pat_…`, `read` or `write`, hashed). MCP in
   database mode: token edits are credited to the owner, marked as agent
   edits with the client name from `initialize`; no token means read-only;
   the hardcoded `AI` user goes away.
5. Deactivation (sign-in refused, sessions and tokens revoked, "deactivated"
   badge wherever the name shows) and reactivation.
6. The first admin: a one-time setup link printed to the log on first start
   while no admin exists, plus `rhizome users add --admin`.

**Done when:** a fresh database-mode instance works with no configuration
(visitors edit as guests), the setup link creates the first admin, MCP writes
need a token and are credited to its owner, and `just test`, `just lint` and
`just build` pass.

---

## Task — 0007.4 Groups, namespaces and permissions

Proposal 0007, sections "Groups and namespaces", "Permissions" and "A default
deployment that just works".

1. Groups sharing the handle namespace with users, group roles (`owner`,
   `member`) and a group default role for members (Editor or Viewer); no
   nesting. Group projects at `/projects/<group>/<slug>`.
2. Project roles Viewer, Editor and Owner, granted to users or groups;
   visibility `private`, `internal` and `public`; instance admins.
3. One `authorize(actor, project, action)` check in the storage layer for
   HTTP and MCP; only Editors take the lock.
4. Project redirects after renaming a project, group or user and after
   moving a project between namespaces.
5. Web: namespace pages (`/projects/<handle>`), project member and
   visibility settings, transfer, group pages and member management, the
   project list split into yours, your groups' and the rest you can see.
6. Defaults: guests on, new projects public, anyone may create projects and
   groups.

**Done when:** private, internal and public projects are enforced for HTTP
and MCP alike, groups own projects, old URLs redirect after renames and
moves, and `just test`, `just lint` and `just build` pass.

---

## Task — 0007.5 Audit trail and activity feed

Proposal 0007, section "Audit trail and activity".

1. The append-only `events` table, written in the same transaction as the
   change it records: saves, renames, moves, visibility and membership
   changes, logins and failed logins, tokens, deactivations.
2. Save hints: the web save carries the undo label, the core's
   `LoggedAction`s, rename effects and view file renames; the server stores
   them in the event payload.
3. The project activity feed on Overview, grouped by edit hold, and the
   instance-wide audit trail for admins.

**Done when:** every write path (web, MCP, CLI) records an event naming who
acted, through what and on which revision, the feed reads as editing
sessions, and `just test`, `just lint` and `just build` pass.

---

## Task — 0007.6 History browsing and baselines

Proposal 0007, sections "History" and "Baselines".

1. A History page listing edit holds and their revisions.
2. `?revision=<n>` and `?baseline=<slug>` open every project page read-only
   at that state, with a banner offering "Back to latest" and "Restore".
3. Restore (a new revision with the old content) and the trash for soft
   deleted projects.
4. Text diffs between two revisions in Monaco's diff editor on the Code page.
5. Baselines: create (Editors), delete (Owners), markers on the History page,
   "Compare with baseline".
6. MCP: `revision` and `baseline` arguments on read tools, `list_revisions`
   and `list_baselines`.

**Done when:** any page can be browsed at a past revision or baseline, a
revision can be restored, baselines can be created and compared, and
`just test`, `just lint` and `just build` pass.

---

## Task — 0007.7 Threads on views and notifications

Proposal 0007, sections "Threads on views" and "Notifications".

1. Threads anchored to a view by point, node (with `fx`, `fy`) or
   connection; one level of replies; resolve and reopen; Markdown; edits and
   deletes recorded as events. Commenting does not take the lock.
2. Anchors follow renames in the same transaction as the save (web hints,
   MCP renames applied on the server, view file renames); threads whose node,
   connection or view is gone are marked outdated at their last position.
3. Pins on Modeling and Explore behind a toolbar toggle, a side panel for the
   open view and a list of every thread in the project.
4. @mentions of users and groups, the in-app inbox behind a bell in the
   navbar, and the `send_email` placeholder that only logs.
5. `GET …/state` gains thread and activity cursors.

**Done when:** people can discuss on a view while someone else edits, pins
follow renamed and moved nodes, mentions reach the inbox, and `just test`,
`just lint` and `just build` pass.

---

## Task — 0007.8 Embed links

Proposal 0007, section "Embed links".

1. Embed links per view, pinned to the latest state or a baseline, with
   optional expiry; tokens (`rhz_share_…`) stored as hashes.
2. The embed page reads the token from the URL fragment and sends it as a
   bearer token; the token reads only `main.hcl` and that view's file at the
   pinned revision.
3. Revoking, expiry, the creator losing access or being deactivated, last
   use tracking, events, and an admin switch that turns embed links off.

**Done when:** a view of a private project renders in a cross-site iframe
through its embed link, revoking the link stops it, the token cannot read
anything else, and `just test`, `just lint` and `just build` pass.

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

---

## Task — 0007.10 Model diff

Proposal 0007, section "Audit trail and activity".

1. `diff_models(before, after)` in `rhizome-core`: components, systems,
   connections, ports and protocols added, removed or changed, using rename
   hints where they exist.
2. The server stores the diff with each revision and builds activity
   summaries from it, so MCP file edits get summaries too.
3. The History page shows the model diff next to the text diff.
4. A `rhizome diff` CLI command for reviewing models in pull requests.

**Done when:** every revision has a model diff, the activity feed no longer
depends on client hints for its summaries, `rhizome diff` compares two
project directories, and `just test`, `just lint` and `just build` pass.

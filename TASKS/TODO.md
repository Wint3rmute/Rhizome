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

## Sign-in doesn't show who I'm signing in as

Sign-in popup only shows this info:

> Sign in
> This one-time link signs this browser in. It works once, within 24 hours of being made.

Definition of done: show the @username of the user I'll be signing in as
immediately on the first popup, not only after i click "sign in".

## Get rid of monospace text on generic buttons, also make them smaller

I'm sure this is the case with buttons on popups, but please inspect other
buttons as well. Start from the impeccable spec - ".impeccable/" and DESIGN.md
- found any info about monospace buttons text and change it to the default font.
Separately, find any info about how large the buttons are and make them smaller
by 20%.

### Clicking on the project card to enter it no longer works

As in title. Make it possible to just click on the card, clicking on the title
is too small of a link, it's slow to point your mouse there.

### Settings rework

Settings are to be split to 2 separate pages, a `/settings` for "Application Settings" and `/projects/<user/group>/<project-name>/settings` for Project Settings.

- Application Settings shall display what's currently shown in the setings popup. The popup shall be removed.
- Project Settings shall display what's currently displayed when entering Project -> Edit from the `/projects` page
- "Settings" shall be a new element on the project navbar
- The cogwheel icon on the navbar shall be removed, "Application Settings" shall be a button displayed in the popup which appears when clicking on your username (top-right on navbar)

### Command-K actions shall show the full project path, not just title

Example: I have 2 users, Anne and Bob. Both have a project named `drone`. I have
access to both of them. Now, when I open the command-K page on the /projects
side, I see 2 entries "Open Project: drone", no way to figure out which is
which. Fix it, show full path for the project: "Anne / Drone".

### Add a configurable welcome banner

Add an env var key which would allow me to insert a welcome banner, set by
the administrator. Backend serves the banner contents as a dedicated endpoint,
frontend pulls it. The banner shall be markdown-rendered in the app. Banner
shall auto-display when entering the page. Banner shall be dismissable and
Frontend shall remember whether the user has dismissed the banner based on the
hash of banner's contents stored in a single key in localstorage.


### After creating a new project, the "edit" button does not show

Steps to reproduce:

1. Log in as guest
2. Create new project
3. Go back to projects list
4. Observe presence of "edit" button next to the project (no edit button!)
5. Refresh the page
6. Observe again (edit button appears)

## Brainstorming: Wayfinding and navigational transparency

The new UI added in 0007.X tasks is not consistent with the rest of the
application in terms of wayfinding and navigational transparency.

Notes from other agent:

> Useful phrase for your description: "The interface provides persistent,
> hierarchical wayfinding through a context-aware sidebar with active-state
> highlighting and breadcrumbs."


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

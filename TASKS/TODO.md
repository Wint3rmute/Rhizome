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

# Viewing project revisions only works on the overview page

When I open project's past revision, I am taken to the overview page with a
nice readable top-bar telling me i'm browsing history. When I change the subpage
(e.g. to to modeling/), the top-bar disappears and I'm immediately transported
to the latest version. This is not good design.

When asked about this task, see how the current code works and suggest a more
polished workflow.

# Task: Settings rework

Settings are to be split to 2 separate pages, a `/settings` for "Application Settings" and `/projects/<user/group>/<project-name>/settings` for Project Settings.

- Application Settings shall display what's currently shown in the setings popup. The popup shall be removed.
- Project Settings shall display what's currently displayed when entering Project -> Edit from the `/projects` page
- "Settings" shall be a new element on the project navbar
- The cogwheel icon on the navbar shall be removed, "Application Settings" shall be a button displayed in the popup which appears when clicking on your username (top-right on navbar)

# Task: Brainstorming: Wayfinding and navigational transparency

The new UI added in 0007.X tasks is not consistent with the rest of the
application in terms of wayfinding and navigational transparency.

Admin area definitely needs a separate page as well, with links to audit trail
and group management.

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

## Task — Prometheus-compatible metrics endpoint

Expose Prometheus text-format metrics from `rhizome-server` so Fly.io can scrape
them (see Fly's `[metrics]` config in `fly.toml`; Fly scrapes every 15s and
keeps ~15 days). Start from Axum's ready-made Prometheus example
(`metrics` + `metrics-exporter-prometheus`, or `axum-prometheus` for the
request middleware) rather than hand-rolling the exposition format.

High-level scope:

- Add a `/metrics` endpoint serving Prometheus text format. Prefer a dedicated
  internal listener (e.g. `RHIZOME_METRICS_ADDR`, default `0.0.0.0:9091`) so
  Fly's proxy does not expose it publicly; add the matching `[metrics]` block
  to `fly.toml` (`port = 9091`, `path = "/metrics"`).
- Instrument HTTP requests with the standard Axum middleware: request count and
  latency histogram, labelled by method, route and status (keep cardinality
  bounded — use the matched route, not raw paths).
- Publish the SQLite database size as a gauge in bytes, e.g.
  `rhizome_sqlite_database_size_bytes`, computed from the database pool with
  `PRAGMA page_count` × `PRAGMA page_size` (consider including the `-wal` file
  size, since database mode uses WAL). Only emit it in database mode; folder
  mode has no database.
- Keep the metric collection cheap and safe on scrape (no blocking the async
  runtime; handle database errors without failing the whole scrape).
- Add tests: an in-process router test asserting the endpoint's content type
  and expected metric names, and a database-mode test asserting the size gauge
  reflects a temp database.

**Done when:** `rhizome web` serves a valid Prometheus `/metrics` response with
HTTP request metrics and `rhizome_sqlite_database_size_bytes` in database mode,
`fly.toml` is configured for Fly scraping, and `just test`, `just lint` and
`just build` pass.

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

# Task: Viewing project revisions only works on the overview page

When I open project's past revision, I am taken to the overview page with a
nice readable top-bar telling me i'm browsing history. When I change the subpage
(e.g. to to modeling/), the top-bar disappears and I'm immediately transported
to the latest version. This is not good design.

When asked about this task, see how the current code works and suggest a more
polished workflow.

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

## Task — Draw projected connections in embeds and previews

When a component isn't placed in a view, the editor draws its connections to the
nearest box that contains it. Embeds, the Overview gallery, Inventory's preview
and the book's examples leave them out. The drone example's `mission-projected`
view shows it: one connection in the editor, none in its embed.

1. `buildFlowScene` (`flows/playback.ts`) already draws these connections and
   their ports. Move that part next to `buildReadOnlyScene`
   (`modeling/scene.ts`) and use it in `DiagramViewer.svelte` and
   `BookExampleView.svelte` too.
2. Add a unit test for `mission-projected` and an e2e test that opens its embed.

If the web app gets its scenes from the planned Rust renderer by then, only the
tests are left to add.

**Done when:** all of them show the same connections as the editor, and
`just test`, `just lint` and `just build` pass.

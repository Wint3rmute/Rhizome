# CLI Interface

## Binary name

`rhizome` (not `mbse` as in the original spec draft — matches the crate name).

## Usage

```
rhizome <command> [options] [path]
```

`path` defaults to `.` (current directory). `path` must be a project root, i.e. contain a `main.hcl` (see [Project Discovery](../SPEC.md#11-project-discovery)); there is no recursive or upward search. `main.hcl`, the view definition files (`views/*.hcl`) and component docs (`docs/*.md`) are compiled; other `.hcl` files are ignored. The project's validators (`scripts/validators/*.js`) run on the compiled model, and what they find are warnings (see [Project Scripts](scripts.md#validators)). Without a `main.hcl` the command fails with an error.

`rhizome lsp` serves the same project: its root is the workspace folder, and it stays inactive (answering with empty diagnostics) until that folder contains `main.hcl`; buffers of files that are not part of the project are ignored.

---

## Commands

| Command | Description                                                                 | Exit code                       |
| ------- | --------------------------------------------------------------------------- | ------------------------------- |
| `check` | Parse project `.hcl` files (`main.hcl`, view files), validate, print errors/warnings. | `0` if no errors, `1` otherwise |
| `score` | Run `check`, then print the completion report.                              | `0` if no errors, `1` otherwise |
| `build` | Run `check` + `score` in sequence. Default when no command given.           | `0` if no errors, `1` otherwise |
| `fmt`   | Canonically format the model `.hcl` files in place (or verify with `--check`). | `0` on success, `1` if files need formatting (with `--check`) or on error |
| `watch` | Run `build`, then re-run on changes to `.hcl` files and scripts.            | `0` on clean exit (Ctrl-C)      |
| `diff`  | Compare the models of two project directories (see [`diff`](#diff--model-changes)). | `0` on success (also when they differ), `1` if either cannot be compared |
| `render` | Run `check`, then draw views and connection breakdowns as SVG or PNG files (see [`render`](#render--diagrams-as-pictures)). | `0` on success, `1` on error |
| `web`   | Serve the web editor over HTTP (frontend + VFS persistence API).            | `0` on clean shutdown, `1` on error |
| `users` | Manage the accounts of a database-mode instance (see [`users`](#users--accounts)). | `0` on success, `1` on error |

Each of `check`, `score`, `build` is a superset of the previous — `build` does
everything. Early abort on errors: if `check` finds errors, `score` is skipped.

---

## `web` — Web Server

```
rhizome web [--addr ADDR] [--data-dir DIR | --folder DIR]
```

Starts an HTTP server (axum) that serves the compiled web frontend and stores
its projects. The server embeds the frontend at compile time (via
`rhizome-server`'s `build.rs`), so the `rhizome` binary is fully
self-contained.

| Flag              | Env var               | Default          | Description                                                                                  |
| ----------------- | --------------------- | ---------------- | -------------------------------------------------------------------------------------------- |
| `--addr`          | `RHIZOME_ADDR`        | `127.0.0.1:3000` | Address to bind the HTTP server to                                                           |
| `--metrics-addr`  | `RHIZOME_METRICS_ADDR` | `0.0.0.0:9091`  | Address to bind the internal Prometheus metrics listener (`GET /metrics`) to; `127.0.0.1:0` picks an ephemeral port |
| `--data-dir`      | `RHIZOME_DATA_DIR`    | `rhizome-data`   | Directory holding the database (`rhizome.db`), created on first start                        |
| `--public-url`    | `RHIZOME_PUBLIC_URL`  |                  | URL people open the web app at, such as `https://rhizome.example`: live updates are served only to pages from there. Unset: worked out from each request (see `GET /api/live`) |
| `--folder`        |                       |                  | Serve this directory in folder mode instead; no database is used                             |

**Database mode** is the default: every project and its whole history live in
one SQLite database, `<data-dir>/rhizome.db`, created (and migrated) on start.
A new data dir starts empty. Every save is a revision: the project's
`version` names its newest revision and the project itself (`"1-…"` after the
first save), and a save based on an older revision, or on another project that
used to be at the address, is refused. Deleting a project moves it
to the trash, where it can be restored or deleted for good; until then its
address stays taken. Projects live in their creator's namespace (the
account's username, see **Accounts** below) and a project's name is its slug.

**Folder mode** serves a directory that holds one plain sub-directory per
project (`main.hcl`, `views/`, `docs/`), so the same files can be edited on
disk and in the browser at the same time. Its projects all live in the `local`
namespace: a project's id is `local/<slug>`, where the slug is the name of its
directory. Its `version` is a hash of the project's content, and deleting a
project removes its directory. While a tab has a project open, the server
watches its directory: an edit made on disk by another program (a text
editor, `git pull`) reaches the tab over the live socket as a `saved` notice
about 200 ms after the files stop changing, and a directory removed or
renamed on disk reads as `deleted`. The server's own saves are announced
once, not again by the watcher.

In folder mode other namespaces answer 404.

**Sessions.** The first request that changes something gets a session cookie
(`rhizome_session`, `HttpOnly`, `SameSite=Lax`); reads never create one. Each
request of the web app also sends `x-rhizome-tab` (an id the tab keeps for
its lifetime) and `x-rhizome-name` (the display name chosen in the browser,
percent-encoded). A project lock belongs to the session plus the tab, so two
tabs of one browser contend like two people; other people see the display
name. Every request that changes something (any method but `GET`, `HEAD` and
`OPTIONS`) must carry `x-rhizome-csrf` with any value, which a cross-site
form cannot send; without it the server answers 403. Folder mode keeps its
sessions in memory, for 30 days.

**Accounts** (database mode only). A session belongs to an account, and the
database keeps only a hash of its token. A session lasts 30 days from its
last use (the cookie is renewed with it), and ends on sign-out or when its
account is deactivated.

- *Guests.* A visitor's first change (an edit, a new project, a token) makes
  a guest account (`guest-` plus 8 hex digits, named after the display name
  the tab sent) and signs the browser in as it, so a fresh instance works with
  no configuration. Lock releases never make one.
- *Namespaces.* An account's username (`handle` in the API) is its namespace: projects are created at
  `<username>/<slug>`, or in a group the account owns; creating one anywhere
  else is refused with 403. Handles are 1 to 39 lowercase letters and digits
  joined by single hyphens; `local`, `new`, `settings` and `admin` are
  reserved. Users and groups share one set of usernames.
- *The first admin.* While no active admin exists, every start prints a
  one-time setup link (`/setup#<token>`) to the log, as a warning. Opening it
  creates the first admin and signs the browser in. The token lives only in
  the server's memory: a restart prints a new one. `rhizome users add
  --admin` makes an admin without it.
- *Sign-in.* There are no passwords yet. `rhizome users sign-in-link` makes a
  one-time link (`/sign-in#<token>`, valid for 24 hours) that signs a browser
  in as an account.
- *Deactivation.* An admin can deactivate an account: its sessions end, its
  access tokens and sign-in links stop working, and it cannot sign in. Its
  name stays wherever it appears, with a "deactivated" badge. Reactivating
  lets it sign in again.
- *Access tokens* (`rhz_pat_` plus 64 hex digits) let MCP clients act for an
  account. Each has a name, a scope (`read` or `write`), an optional expiry
  and a last-use time. The secret is shown once; the database keeps its hash.
- *Groups* own projects at `<group>/<slug>`. Only admins create them; the
  admin who does becomes its owner. A group's owners manage it (name, username, default
  role, members) and are Owners of its projects; its members get the group's
  default role (`editor` or `viewer`) on them. A group keeps at least one
  owner. Groups do not nest.
- *Roles.* On a project a person is a Viewer (reads, exports, sees history),
  an Editor (also edits and takes the lock) or an Owner (also changes its
  visibility and members, renames, moves and deletes it). Their role is the
  highest of: Owner in their own namespace, what the project grants them or
  a group they are in, and their role in the group that owns it. Instance
  admins are Owners of every project, including projects in the trash.
- *Visibility.* A project is `private` (namespace roles, explicit project
  grants, and instance admins), `internal` (also every signed-in account,
  guests included, as Viewers) or `public` (also anyone, as Viewers).
  Visibility never lowers an instance admin's Owner role. A new project
  is public unless the save that creates it names another visibility, which
  the web app always does (Internal by default). A project the caller cannot read answers 404, as if it did not
  exist; a change their role does not allow answers 403. The same check guards the HTTP routes and MCP.
- *Redirects.* Renaming or moving a project, or renaming a user's or group's
  username, leaves the old address behind: reads there answer 308 to the new
  one (`Location` plus `{ movedTo }`), until a project takes the address.

The server exposes the routes below. The project routes that take a body
(`PATCH` and `PUT`) take JSON and require `Content-Type: application/json`
(415 otherwise); a body that is not the expected JSON is refused with 400.

**Metrics.** A dedicated internal listener (`--metrics-addr`, default
`0.0.0.0:9091`, not the public app listener) serves Prometheus text format at
`GET /metrics`. Besides HTTP traffic per route and database sizes, it counts
who uses the API:

- `rhizome_authenticated_requests_total{username="…"}` — requests from each
  signed-in account, guests included, through a browser session or an MCP
  access token.
- `rhizome_unauthenticated_requests_total` — requests without a valid session
  or token, all together. This includes the request that makes a visitor's
  guest account, requests refused for a missing `x-rhizome-csrf` header, and
  every request in folder mode, which has no accounts.

These counts cover the routes that check who is calling: `/mcp` and the
account, group, project and live-update routes under `/api`. Pages, assets,
`/healthz`, `/api/version`, `/api/instance`, `/api/welcome-banner`,
`/api/embed` and `/api/sentry` are only in `http_requests_total`. The counts
live in memory and start again from zero with the server. Each one also starts
again when more than 60 minutes pass between two requests of that user (or of
all unauthenticated callers together). Nothing is limited based on them. The
listener has no authentication and shows usernames, so keep it off the public
internet.

- `GET /healthz` — liveness probe, returns `ok`
- `GET /api/welcome-banner` — public in both server modes. Set
  `RHIZOME_WELCOME_BANNER` to Markdown before starting `rhizome web`.
  Returns `{ markdown, hash }` with the hex SHA-256 of the original text,
  or `null` when unset or blank. The app shows the banner on load unless
  its hash matches the last dismissal in this browser's local storage.
- `GET /api/instance` — `{ mode, features, loginProviders }`. `mode` is
  `database` or `folder`. In database mode `features` is `["accounts"]`,
  plus `"embedLinks"` while an admin leaves embed links on, and
  `loginProviders` is `["guest"]`; folder mode has neither. The web app reads
  it at start-up and shows that the server is unreachable while it gets no
  answer.
- `GET /api/me` — `{ user, displayName }`. `user` is the signed-in account,
  `{ handle, displayName, isAdmin, isGuest, deactivated, createdAt }`, or
  `null` (always in folder mode); `displayName` is the last name the session
  sent, if any.
- `PATCH /api/me` — `{ displayName?, handle? }` renames the account (400 for
  a blank name) or changes its username (409 when taken), which moves its
  projects along. A visitor without one gets a guest account first, so `{}` makes sure
  there is an account. Answers like `GET /api/me`.
- `GET /api/me/tokens` — the account's access tokens, newest first, as
  `{ tokens: [{ id, name, scope, createdAt, lastUsedAt, expiresAt }] }`.
- `POST /api/me/tokens` — `{ name, scope, expiresInDays? }` (1 to 366 days;
  absent means it never expires) makes a token and answers 201
  `{ token, accessToken }`, where `token` is the secret, shown only this once.
- `DELETE /api/me/tokens/{id}` — revoke one of the account's tokens (204, or
  404).
- `POST /api/auth/logout` — end this browser's session and clear its cookie
  (204).
- `POST /api/auth/link` — `{ token }` signs the browser in with a sign-in
  link, answering like `GET /api/me`; 400 for a used, expired or unknown link
  or a deactivated account.
- `POST /api/auth/link/peek` — `{ token }` answers like `GET /api/me` naming
  whose sign-in link it is without using it up; 400 for a used, expired or
  unknown link or a deactivated account.
- `POST /api/setup` — `{ token, handle, displayName }` creates the first admin
  with the setup link and signs the browser in (201); 403 for a wrong or used
  link, 400 for a bad username or name.
- `GET /api/admin/users` — every account, by username, as `{ users: [...] }`.
- `PATCH /api/admin/users/{handle}` — `{ active }` deactivates (`false`) or
  reactivates (`true`) an account and answers it; admins cannot deactivate
  themselves (400).
- `GET /api/admin/events?before=&limit=&kind=` — the audit trail, newest
  first, as `{ events, next }`: everything recorded on the instance (see
  below). `kind` keeps the events whose kind starts with it (`auth.`,
  `project.`, …), `limit` is 1 to 200 (50 by default), and `next` is the
  `before` of the following page (`null` on the last). The admin routes
  answer 401 without an account and 403 for one that is not an admin's.
- `GET /api/admin/settings` — the instance settings, as `{ settings: {
  embedLinks } }`. `PATCH /api/admin/settings` `{ embedLinks? }` changes the
  ones it names (recorded as `settings.changed`) and answers them all.
  Admins only. Turning embed links off stops every embed link and refuses
  new ones; turning them on again revives them.
- `GET /api/projects` — every project the caller can see, as
  `{ projects: [...] }`; `?namespace=` keeps one namespace's and `?q=` those
  whose name or slug contains it. Each entry is
  `{ id, namespace, slug, name, createdAt, updatedAt }` (`id` is
  `namespace/slug`) plus its lock state: `lockedBy` (the holder's display name
  or `null`), `lockExpiresAt` while held, and `lockedByYou`. In database mode
  it also has `visibility`, the caller's `role`, and `namespaceDisplayName`
  when the user or group has a display name. No file contents.
- `GET /api/projects/{namespace}/{slug}` — one project's entry with its
  `version` and lock state, 404 when there is none (or the caller cannot see
  it), 410 `{ inTrash }` when it is in the trash, and 308 when it moved.
- `PATCH /api/projects/{namespace}/{slug}` — `{ visibility?, namespace?,
  name? }`, applied in that order; owners only (403). `namespace` moves the
  project to the caller's own namespace or a group they own, keeping its
  slug. `name` renames it: the server derives the new slug from the name and
  moves the project as a whole (in folder mode its directory, so hidden files
  such as `.git` go along; in database mode its history too). Answers the
  new entry. A taken address is refused with 409 `{ exists }` (plus
  `inTrash: true` when a project in the trash holds it), a lock held
  elsewhere (on either address) with 409 naming the holder, a name with no
  letters or digits with 400, and an empty body with 400.
- `DELETE /api/projects/{namespace}/{slug}` — delete the project (lock
  taken first, then freed), so one client can never delete another's
  projects; owners only. Database mode moves it to the trash; folder mode
  removes its directory.
- `GET /api/projects/{namespace}/{slug}/members` — the people and groups the
  project grants a role, as `{ members: [{ kind, handle, displayName, role,
  deactivated }] }` (`kind` is `user` or `group`). Owners only.
- `PUT /api/projects/{namespace}/{slug}/members` — `{ handle, role }` grants
  a user or group a role, or changes theirs, and answers the members; 404 for
  an unknown username. Owners only.
- `DELETE /api/projects/{namespace}/{slug}/members/{handle}` — take back what
  the project grants a user or group (204, or 404). Owners only.
- `GET /api/projects/{namespace}/{slug}/files` — the project's tree:
  `{ project, version, creation?, files: [{ path, content?, updatedAt? }] }`,
  paths project-relative, directories without `content`. `creation` is the
  mark of the save that created the project, while the server remembers it
  (until a restart at most): a client whose first save got no answer tells by
  it whether this is its project. In database mode
  `?revision=<n>` or `?baseline=<slug>` reads the tree as it was then and
  adds `revision` (the number read) and `baseline`; `version` stays the
  newest revision's. Naming both is 400, an unknown revision or baseline 404.
  `?path=` (once per path) answers only those entries of the
  newest tree and lists the ones that do not exist as `missing`. A path must
  be spelled as the tree spells it (no `./`, no empty segment), or it is 400.
- `GET /api/projects/{namespace}/{slug}/revisions?before=&limit=` — the
  project's revisions, newest first, as `{ revisions: [{ number, createdAt,
  author, authorName, via, agent, client, hold, details, modelDiff }], next }`.
  `details` is what the save's audit event recorded (`label`, `tool`,
  `files` added, changed and removed, `restoredFrom`); `modelDiff` is what
  the save changed in model terms, `{ comparable, changes: [{ entity, path,
  change, from?, fields? }] }`, worked out by the server when it saves
  (`rhizome_core::diff_models`, with the rename effects the save reported to
  pair renamed entities), against the revision before (the empty model for
  revision 1). `comparable` is `false` when either model does not resolve,
  and `changes` is then empty. `next` is the `before` of the next page, or
  `null`. `GET …/revisions/{n}` answers one. 404 in folder mode.
- `POST /api/projects/{namespace}/{slug}/revisions/{n}/restore` — save
  revision n's content as a new revision (history is never rewritten),
  labelled "Restore revision n", under the caller's lock; answers
  `{ version }`. Editors only. Restoring what the newest revision already
  holds adds nothing.
- `GET /api/projects/{namespace}/{slug}/baselines` — the project's
  baselines, newest revision first, as `{ baselines: [{ slug, name,
  description, revision, author, createdAt }] }`.
- `POST /api/projects/{namespace}/{slug}/baselines` — `{ name, description?,
  revision? }` names a revision (the newest when left out) as a baseline
  (201). The slug comes from the name, like a project's; 409 `{ exists }`
  when the project has one already. Editors only. A baseline never changes
  once created.
- `DELETE /api/projects/{namespace}/{slug}/baselines/{slug}` — delete a
  baseline (204); its revision stays. Owners only.
- `GET /api/projects/{namespace}/{slug}/embed-links` — the project's embed
  links that are not revoked, newest first, as `{ links: [{ id, view,
  baseline, creator, createdAt, expiresAt, lastUsedAt }] }`. Editors only.
- `POST /api/projects/{namespace}/{slug}/embed-links` — `{ view, baseline?,
  expiresInDays? }` (1 to 366 days; absent means it never expires) makes an
  embed link to the view with that label (its file's name without folders
  and `.hcl`), showing the newest revision or the baseline, and answers 201
  `{ token, link }`. `token` (`rhz_share_` + 64 hex digits) is shown only
  this once; the server keeps its SHA-256. 404 for a view the state does not
  have or an unknown baseline, 403 while an admin turned embed links off.
  Editors only. `DELETE …/embed-links/{id}` revokes one (204). Both are
  recorded (`embed_link.created`, `embed_link.revoked`).
- `GET /api/embed` — what the embed link whose token the request sends as
  `Authorization: Bearer rhz_share_…` shows: `{ project: { id, namespace,
  slug, name }, view, path, revision, baseline, files }`, where `files`
  holds `main.hcl` and the view's file (`path`) at the newest revision or
  the pinned baseline, and nothing else. The token opens no other route.
  401 when the token is missing, unknown, revoked or expired, its creator is
  deactivated or no longer an Editor of the project, the project is in the
  trash, the baseline was deleted or embed links are off; 404 when the view
  is gone. Answered with `Cache-Control: no-store`; the last use is recorded
  at most once a minute. 404 in folder mode.
- `PUT /api/projects/{namespace}/{slug}/files` — replace the project's tree
  (`{ base_revision?, in_flight?, creation?, visibility?, files: [{ path, content? }], hints? }`), creating the
  project when needed. `hints` say what the save did, for the audit trail
  only: `label` (the undo label), `actions` (the core's logged actions),
  `renames` (rename effects) and `moved` (files moved, old path to new);
  anything else in them is dropped. `base_revision` is the `version` the save started from.
  `"0"` stands for no project: the save creates it, and is refused when there is one by now.
  In folder mode anything at that address refuses it, also a directory that
  is not a project, and a creation that fails leaves nothing behind.
  Such a save can carry `creation`, any mark of up to 64 characters, and in
  database mode `visibility`, who may see the new project (`public` when
  absent); on any other save `visibility` changes nothing.
  A page being closed adds `in_flight: true` when an earlier save of the same
  tab may not be answered yet: the base then also stands for the versions
  that tab's own saves made out of it, and nobody else's.
  Editors only (403). The lock is taken first (free projects auto-acquire); a stale `base_revision` is
  refused with 409 and the current version (so is any base for a project that
  is gone: a stale page cannot bring it back), and an address a project in the
  trash holds with 409 `{ exists, inTrash }`. In database mode the save adds a
  revision, unless it changes nothing; in folder mode only this project's
  directory is ever touched, and what `GET .../files` leaves out (hidden
  entries, symlinks, files that are not text) stays, with the directories it
  is in. A save that would replace one of those is refused with 400.
- `PATCH /api/projects/{namespace}/{slug}/files` — change only some files
  (`{ base_revision?, in_flight?, changes: { path: content | null }, hints? }`, `null`
  deletes the file): a `PUT` of the stored tree with the changes applied,
  directories a new file needs added, with the same lock, checks, revision
  and answer. It is always checked against the version of the tree it was
  applied to, so `base_revision` has to be that one. Only for a project that exists (404).
- `DELETE /api/projects/{namespace}/{slug}/activity/{event}` — removes one
  feed entry and the inbox entries pointing at it. Owners (and admins) only;
  saves answer 400. Records an `admin.event_deleted` event holding only the
  deleted entry's id and kind, never what it said.
- `GET /api/projects/{namespace}/{slug}/activity?before=&limit=` — the
  project's activity feed for anyone who can read it, newest first, as
  `{ entries, next }`. Consecutive saves by one account under one lock hold
  are one `{ type: "edits", actor, via, agent, client, from, to,
  firstRevision, lastRevision, saves, created, labels, changes, highlights,
  firstEvent, lastEvent }` entry, where `changes` counts the model changes
  of its saves (`{ added, removed, changed, renamed }`, summed from their
  stored model diffs, so MCP edits count and no client hint is needed) and
  `highlights` lists the first twelve of them, oldest first; every other event is `{ type: "event", ... }` like the
  audit trail's. Membership changes show to owners only. 404 in folder mode.
- `GET /api/projects/{namespace}/{slug}/threads` — every thread on the
  project's views, oldest first, as `{ threads: [{ id, view, anchor,
  outdated, revision, author, createdAt, resolvedAt, resolvedBy, comments:
  [{ id, author, body, createdAt, editedAt, deletedAt }] }] }`. `anchor` is
  `{ kind: "point", x, y }`, `{ kind: "node", node, fx, fy, x, y }` (the
  node's key and the spot as fractions of its size) or `{ kind:
  "connection", system, connection, x, y }`; `x`, `y` are the last known
  position, where an `outdated` thread (its node, connection or view is
  gone) stays. A deleted comment keeps its place with a null `body`. Anyone
  who can read the project; 404 in folder mode.
- `POST /api/projects/{namespace}/{slug}/threads` — `{ view, anchor, body }`
  starts a thread on a view (201, the thread), recording the revision it was
  started on. `PATCH …/threads/{id}` accepts either `{ resolved }` to resolve
  or reopen, or `{ anchor }` to move the pin on the same view. Only the thread
  author may move it, to a point or node. The original revision is retained.
  `POST …/threads/{id}/comments` `{ body }` replies (201). `PATCH
  …/comments/{id}` `{ body }` edits your own comment, `DELETE …/comments/{id}`
  deletes any comment, for Owners (and so instance admins) only; both answer
  the thread. Events never carry a comment's old text; deleting a comment also
  removes its text from the events that quoted it. Bodies are
  Markdown, at most 10 000 characters. Anyone signed in who can read the
  project may comment, except guests on a public project that grants them
  no role; commenting never takes the lock. `@handle` mentions of users and
  groups, and replies in a thread you took part in, notify the people who
  can read the project. Saves move anchors with renames (the web's `renames`
  and `moved` hints, MCP renames) in the same transaction and mark threads
  outdated or current again. Thread and comment changes are recorded as
  `thread.created`, `thread.moved`, `thread.resolved`, `thread.reopened`, `comment.created`,
  `comment.edited` and `comment.deleted` events.
- `GET /api/me/notifications?before=&limit=` — the caller's inbox, newest
  first, as `{ notifications: [{ id, reason, read, event }], unread, next }`;
  `reason` is `mention`, `reply` or `member` (a role granted on a project),
  `event` the audit event behind it. An empty inbox for a visitor without an
  account. `PATCH /api/me/notifications` `{ ids? }` marks those (or all)
  read and answers `{ unread }`. Each notification also goes to
  `send_email`, which only logs for now.
- `GET /api/live` — a WebSocket that tells open tabs what changed, so they
  never poll. A tab says `hello {tab}` and `subscribe {project}` (and
  `unsubscribe`); the server answers each subscription with a `state`: the
  project's `id`, `version` and the caller's `role`, who holds its lock
  (`lockedBy`, `lockExpiresAt`) and whether that is this tab (`lockedByYou`),
  and in database mode two cursors, `threads` (the newest thread or comment
  event) and `activity` (the newest event of the project). Then it sends
  `saved {version, yours, previous?, paths?}` (a `PATCH` names the version
  it replaced and the files it changed), `lock`, `moved {to}`, `deleted`,
  `unavailable` and `cursors {threads, activity}` (a thread, comment or
  other event was recorded) as they happen. For a signed-in account in
  database mode, `welcome` carries the account's `unread` notification
  count and `inbox {unread}` follows whenever it changes (`welcome` leaves it
  out when it cannot be read, and `inbox` then follows once it can), and
  `account` is its handle (null without one). A change of members, a group's included, or of
  the visibility sends `state` again with the new role, or `unavailable`;
  `moved` names only an address the caller may see. When the session ends
  (sign-out, expiry, a deactivated account) the socket closes with code 4401
  and lets go of its tab's locks, and the tab reconnects as whoever it is by
  then. A tab may send
  `presence {name, hidden, project, view}` (whether it is in the background
  and what it shows of `project`; `subscribe {project, view}` takes the view
  too). Only the viewers of that project are told the view. Every subscriber
  then gets `presence {viewers}` with one
  entry per other person viewing the project, `{name, guest, view, hidden,
  holding}`, on subscribing and whenever it or the lock changes. Reads and writes stay on the REST routes. A
  page on another origin may not open it: scheme, host and port have to match
  `--public-url`, or without it the request's `Host` over the scheme the proxy
  in front tells in `X-Forwarded-Proto` (`http` without that header). An
  instance behind an HTTPS proxy needs one of the two. The protocol is described in
  `crates/rhizome-server/src/live_api.rs`.
- `POST /api/projects/{namespace}/{slug}/lock` — take (or renew) the project's
  lock for the calling tab. Held by someone else, the edit is refused with 409
  naming the holder; Viewers are refused with 403. The lease (15 s) is
  renewed every 5 s while the holding tab's live socket (`GET /api/live`)
  is open, without touching the idle timer; a renewal for a tab whose role
  dropped below Editor frees the lock. Once the socket closes the lease
  lapses on its own, and a reconnect within it keeps the lock: following
  the project renews the lease at once.
- `POST /api/projects/{namespace}/{slug}/release` — free the project when the
  calling tab holds it (the Unlock button). Anyone else's live lock is
  left alone (409); releasing a free project is a no-op (204).
- `GET /api/trash` — the projects in the trash the caller owns, most recently
  deleted first,
  as `{ projects: [...] }` with each entry's `deletedAt`. Always empty in
  folder mode.
- `POST /api/trash/{namespace}/{slug}/restore` — take the project out of the
  trash as it was, and answer its entry; 404 when the trash holds no such
  project.
- `DELETE /api/trash/{namespace}/{slug}` — delete the project in the trash for
  good, with its history, which frees its address (204); 404 when the trash
  holds no such project.
- `GET /api/groups` — the caller's groups, as `{ groups: [{ handle,
  displayName, defaultRole, createdAt, yourRole }] }`; empty without an
  account.
- `POST /api/groups` — `{ handle, displayName? }` creates a group the caller
  owns (201); admins only (403); 409 when the username is taken by a user or group.
- `GET /api/groups/{handle}` — one group; for its members (and admins) also
  `members: [{ user, role }]`, owners first. 404 when there is none.
- `PATCH /api/groups/{handle}` — `{ displayName?, defaultRole?, handle? }`;
  owners only. A new username moves the group's projects along.
- `PUT /api/groups/{handle}/members` — `{ handle, role }` (`owner` or
  `member`) adds a user or changes their role, and answers the members;
  owners only. The last owner stays one (409).
- `DELETE /api/groups/{handle}/members/{user}` — owners take anyone out, and
  members can leave (204); the last owner stays (409).
- `GET /api/handles?q=` — up to ten users and groups whose username or name
  starts with `q`, as `{ handles: [{ kind, handle, displayName, deactivated }]
  }`, for member pickers.
- `GET /api/handles/{handle}` — the user or group behind a username; 404 when
  nobody has it.
- `/mcp` — the MCP server, with the same project ids and the same roles and
  visibility as the HTTP routes. An old address is refused with a message
  naming the new one. Each MCP session holds
  locks on its own. In database mode a client sends an access token as
  `Authorization: Bearer rhz_pat_…`: an unknown, expired or revoked one is
  refused with 401. Without a token the tools that only read work and every
  writing tool is refused; a `read` token is the same. With a `write` token
  the edits are credited to the token's owner and marked as an agent's,
  shown as "<name> via <client>", where the client is the name it gave in
  `initialize`. In folder mode there are no tokens: MCP sessions write as
  `AI`. `render_diagram` answers with a PNG image of one view (`view`, its
  label) or of one connection breakdown (`connection`, its label or path),
  drawn as `rhizome render` draws it, in the light theme without the grid, at
  one pixel per canvas unit or fewer to keep both sides within 2000 pixels.
  A project with errors, and a view that places no components, answer with a
  tool error. In database mode `list_files`, `read_file`, `check_project` and
  `render_diagram`
  take an optional `revision` or `baseline` to read the project as it was
  then, and `list_revisions` and `list_baselines` list them.
- `GET /*` — the embedded SPA frontend (falls back to the shell for client-side
  routes). Its files are compressed at build time and sent with Brotli or gzip
  to clients that accept it. API responses are not compressed.

**The audit trail** (database mode, proposal 0007). Every change appends one
row to the `events` table, in the same transaction as the change: who acted
(the account, the session or access token, and whether an agent acted with
its MCP client), how (`web`, `mcp`, `cli` or `system`), what it happened to
(a project, with its address at the time, or a group), the revision it
created, a kind and kind-specific details. The kinds are `project.created`,
`project.saved` (with the files added, changed and removed, and the web
save's hints or the MCP tool and its logged actions), `project.renamed`,
`project.moved`, `project.visibility_changed`, `project.deleted`,
`project.restored`, `project.purged`, `baseline.created`,
`baseline.deleted`, `embed_link.created`, `embed_link.revoked`,
`member.role_changed`,
`member.removed`, `group.created`, `group.updated`, `group.handle_changed`,
`group.member_role_changed`, `group.member_removed`, `user.created`,
`user.renamed`, `user.handle_changed`, `user.deactivated`,
`user.reactivated`, `auth.login` (with how: guest, sign-in link, setup),
`auth.login_failed` (a used or unknown sign-in link, a wrong setup link, an
unknown, expired or revoked access token), `auth.logout`,
`auth.link_created`, `token.created`, `token.revoked` and
`settings.changed`. A save's model diff is not in its event: it is stored
on the revision itself (`revisions.model_diff`), computed in the same
transaction, and the server fills it in for revisions saved before it
existed when it starts. The table's
triggers refuse changes and deletions except those the server makes on
purpose. Purging a project (deleting it for good) erases its events and the
notifications they caused; only the `project.purged` event stays, with the
project's address but not its id. The `rhizome users` commands are recorded as the
command line.

Folder mode has no accounts and assumes a trusted environment.

---

## `diff` — Model changes

```
rhizome diff <before> <after>
```

Compares the models of two project directories and lists what changed in
model terms: the systems, components, ports, connections and protocols added,
removed, changed or renamed. It is made for reviewing a model change in a
pull request, with the base branch checked out in a second directory (for
example with `git worktree add ../base origin/main`). Both directories must be
projects (contain `main.hcl`) whose models resolve; view files and docs do not
take part.

```
~ component battery (tags)
+ component charger
- port battery/power-out
1 added, 1 removed, 1 changed, 0 renamed
```

`+` is added, `-` removed, `~` changed (with the attributes that differ) and
`>` renamed (`> component a -> b`). Entities are matched by name, so from two
directories alone a rename reads as one entity removed and another added; the
web server, which sees the rename operations, pairs them. Everything inside an
instance is a copy of its definition, so a change to a definition is listed
once, on the definition. With no differences the command prints `no model
changes`. With `--json` it prints the diff as the server stores it with each
revision: `{ "comparable": true, "changes": [{ "entity", "path", "change",
"from"?, "fields"? }] }`.

A difference is not a failure: the exit code is `1` only when a directory has
no `main.hcl` or its model does not resolve.

---

## `render` — Diagrams as pictures

```
rhizome render [--view LABEL]... [--connection LABEL]... [--out DIR]
               [--format svg|png] [--theme light|dark|netrunner] [--scale N]
               [--no-grid] [path]
```

Draws views and [connection breakdowns](frontend.md#connection-breakdown) as the
web app shows them, without a browser. Each becomes a file named after its
label, such as `overview.svg`, and the command prints the path of every file it
writes. In CI, this keeps the pictures in a project's documentation up to date.

| Flag        | Default | Description                                                             |
| ----------- | ------- | ----------------------------------------------------------------------- |
| `--view`    |         | Draw only the view with this label. Can be given several times. Without it and `--connection`: draw every view |
| `--connection` |      | Draw the breakdown of the connection with this label. Can be given several times. One in a system comes before those in reusable components. When several still have the label, give the whole path of one, such as `drone/left-arm/power` |
| `--out`     | `.`     | Directory for the files, created when it does not exist yet. Older files of the same name are replaced |
| `--format`  | `svg`   | `svg` or `png`                                                          |
| `--theme`   | `light` | The colours: `light`, `dark` or `netrunner`, as in the web app          |
| `--scale`   | `2`     | Pixels of a PNG for each unit of the canvas, from 1 to 255              |
| `--no-grid` |         | Leave out the grid behind the diagram                                   |

Text is drawn as shapes in the fonts of the web app, Inter and JetBrains Mono,
so a picture looks the same everywhere. A character that neither font has,
such as an emoji, is drawn as an empty box. In an SVG, a name in a breakdown that
is cut short has the whole one in its tooltip. The picture ends 40 units or more
from the diagram, and a PNG has at most 100 million pixels.

A breakdown has all of its layers. Its first blocking connection is selected, as
when the web app opens it.

The project is checked first, and what is wrong with it is printed as `check`
prints it. The exit code is `1` when it has errors. It is also `1` when the
project has no view or no breakdown with a given label, when a label or a path
fits several connections, when there is nothing to draw, or when two pictures
would have the same name. Nothing is drawn then. With
`--strict`, warnings make it `1` too, but the pictures are still written, just as
`score` still prints its report. With `--json`, the paths of the files are in the
[JSON object](#--json-output-shape) as `files`.

---
## `users` — Accounts

```
rhizome users [--data-dir DIR] <action>
```

Manages the accounts of a database-mode instance, over the same database as
`rhizome web --data-dir DIR` (same flag, env var and default). It works while
the server runs.

| Action                                   | Does                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------- |
| `list`                                   | Print every account: username, display name and flags (admin, guest, deactivated), tab-separated. |
| `add <username> [--name NAME] [--admin]`   | Create an account (the name defaults to the username) and print a sign-in link for it. |
| `sign-in-link <username>`                  | Print a one-time sign-in link (`/sign-in#<token>`, valid for 24 hours).    |
| `deactivate <username>`                    | Deactivate an account: its sessions, access tokens and links stop working. |
| `reactivate <username>`                    | Let a deactivated account sign in again.                                    |

A link is printed on stdout as a path, to be opened on the server's address;
the explanation goes to stderr.

---

## Global Options

| Flag       | Short | Type   | Default | Description                                |
| ---------- | ----- | ------ | ------- | ------------------------------------------ |
| `--strict`   |       | flag   | `false` | Treat warnings as errors (exit `1` on any warning) |
| `--json`     |       | flag   | `false` | Machine-readable JSON output (for CI/CD)   |
| `--no-color` |       | flag   | `false` | Disable ANSI color codes in output         |
| `--warning-level` |  | enum   | `component` | Least-detailed warning level to report: `business`, `architectural`, or `component`. Warnings are cumulative, so a lower level reports fewer of them; see [warning levels](warning-levels.md). Ignored by `fmt`. |

### `--json` output shape

When `--json` is set, all output is a single JSON object on stdout. Stderr
remains human-readable for fatal parse errors.

```jsonc
{
  "errors": [
    { "code": "E002", "file": "main.hcl", "line": 14, "message": "..." }
  ],
  "warnings": [
    { "code": "W001", "file": "main.hcl", "line": 31, "message": "..." }
  ],
  // the level the warnings above were filtered to
  "warning_level": "component",
  // present only if check passed:
  "score": {
    "system": "mini-drone",
    "components": { "complete": 8, "total": 12 },
    "ports": { "complete": 4, "total": 8 },
    "connections": { "complete": 3, "total": 7 },
    "messages": { "complete": 5, "total": 10 },
    "overall": { "complete": 20, "total": 37, "percent": 54.1 }
  },
  // present only for `render`, whose output has no score:
  "files": ["pictures/overview.svg"]
}
```

---

## Implementation Notes

Use `clap` with derive API. Sketch:

```rust
#[derive(Parser)]
#[command(name = "rhizome", version, about = "MBSE model checker")]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,

    /// Path to project directory containing .hcl files
    #[arg(default_value = ".")]
    path: PathBuf,

    /// Treat warnings as errors
    #[arg(long)]
    strict: bool,

    /// JSON output for CI/CD
    #[arg(long)]
    json: bool,

    /// Disable colored output
    #[arg(long)]
    no_color: bool,

    /// Least-detailed warning level to report
    #[arg(long, global = true, default_value_t = WarningLevel::Component)]
    warning_level: WarningLevel,
}

#[derive(Subcommand)]
enum Command {
    Check,
    Score,
    Build,
}
```

When `command` is `None`, default to `Build`.

### Color handling

Respect `--no-color`, `NO_COLOR` env var, and non-TTY detection (in that
priority order). Use `colored` or `owo-colors` with a global toggle.

### Pipeline

Each command maps to a sequence of pipeline stages:

```
check → parse_all → merge → resolve (with validation) → run validators → filter by warning level
score → check + compute_scores + print_report
build → check + score
render → check + draw_views
```

Warnings below the selected `--warning-level` are dropped as soon as the
compile finishes — before the summary line, the `--strict` escalation, and the
JSON encoding — so every downstream count sees one consistent set. Errors are
never dropped.

The resolved `Model` (see [models.md](models.md#resolved-models)) is the input
to all stages after `check`.

### Error/warning formatting

Human-readable (default):

```
✗ E002  connections.hcl:14  connection "uart-link" references undefined component "gps-module"
⚠ W001  fc.hcl:31           component "power-regulator" has no child components (leaf=false)
```

Format: `{icon} {code}  {file}:{line}  {message}`

Summary line after all diagnostics:

```
1 error, 2 warnings — aborting (fix errors to continue)
```

or:

```
0 errors, 2 warnings
```

## Example Session

```bash
$ rhizome build ./drone-project/

  Parsing 2 files...
  ✓ Parsed: main.hcl, views/overview.hcl

  Validation:
  ✗ E002  main.hcl:14  connection "uart-link" references undefined component "gps-module"
  ⚠ W001  main.hcl:31  component "power-regulator" has no child components (leaf=false)
  ⚠ W004  main.hcl:82  component "motor" is missing a full_name

  1 error, 2 warnings — aborting (fix errors to continue)
```

```bash
$ rhizome build ./drone-project/   # after fix

  Parsing 2 files... ✓

  Validation:
  ⚠ W001  main.hcl:31  component "power-regulator" has no child components (leaf=false)
  ⚠ W004  main.hcl:82  component "motor" is missing a full_name
  0 errors, 2 warnings

  Completion Report — mini-drone
  ───────────────────────────────────
  Components:   8/12 complete  (66.7%)
  Ports:        4/8  complete  (50.0%)
  Connections:  3/7  complete  (42.9%)
  Messages:     5/10 complete  (50.0%)
  ───────────────────────────────────
  Overall:      20/37           54.1%

  Done.
```

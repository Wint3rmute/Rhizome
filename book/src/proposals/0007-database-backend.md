# 0007: Database Backend, Accounts and Collaboration

- **Status:** accepted
- **Author:** @wint3rmute
- **Created:** 2026.12.13

## Motivation

`rhizome web` was built for a trusted, single-team setup. Running it as a
production service, where strangers and several teams share one instance,
runs into these limits:

- **Storage is a directory of plain files.** There is no history: every save
  overwrites the previous one, and a deleted project is `rm -rf`. Nothing
  records who changed what.
- **Identity is a trusted header.** The web app makes up a `guest-xxxx` name
  in `localStorage` and sends it as `x-rhizome-user`. The server believes it.
  MCP clients are all the hardcoded user `AI`.
- **There is no ownership.** Every visitor sees and can edit or delete every
  project on the instance.
- **The bootstrap call does not scale.** `GET /api/vfs` returns every file of
  every project, and it would leak private projects once there are any.
- **A project rename is a delete plus a create.** The address is derived from
  the name, so the server sees the old project disappear and a new one
  appear. Anything attached to the project (history, discussions, members)
  would be lost on rename.
- **There is nowhere to talk about the model.** Annotations are part of the
  view itself; there are no threads, mentions or activity feed.

This proposal adds a database-backed server mode with accounts, groups,
permissions, history, baselines, an audit trail, discussion threads on views
and embed links, while keeping the two ways Rhizome is used without a
database: the browser-only app and a server over plain folders.

## Design

### Deployment modes

There are three modes and one web app.

| Mode | Started with | Storage | Accounts, history, threads |
| ---- | ------------ | ------- | -------------------------- |
| **Browser only** | the static web build, no server | `localStorage` (today's `LocalStorageProjectStore`) | no |
| **Folder** | `rhizome web --folder <dir>` | one plain directory per project, exactly as today | no |
| **Database** | `rhizome web` (the default) | SQLite at `<data-dir>/rhizome.db` | yes |

- **Folder mode** keeps today's data dir behavior, so the examples (or any
  repository) can still be edited on disk and in the browser at the same
  time. Outside edits still show up as a version change. MCP stays open, as
  it is today.
- **Database mode** is the default for `rhizome web`. The data dir flag and
  `RHIZOME_DATA_DIR` keep their meaning, so the Fly deployment gets
  `/data/rhizome.db` without a config change. A new instance starts with an
  empty database. Existing data dirs are not imported.
- Both server modes implement the same project and file endpoints (see
  [Frontend API](#frontend-api)), so the web app has one server client. The
  storage sits behind one Rust trait with a folder implementation and a
  database implementation. HTTP handlers and MCP tools call the same trait,
  the way they share the lock manager today.
- `GET /api/instance` tells the web app which mode it is talking to, which
  features are on and which login providers exist. The app hides what the mode
  lacks. No answer means browser-only mode.
- Backups of the database file are left to the operator.

### Storage

- **Driver:** [`sqlx`](https://docs.rs/sqlx) with its SQLite driver and
  built-in pool. Migrations live in `crates/rhizome-server/migrations/` and are
  built into the binary with `sqlx::migrate!`, which runs them at startup.
- **Compile-time checked queries:** the `query!` macros check SQL against a
  database at compile time, and the Nix build has none. The checked query
  metadata is committed as the `.sqlx/` cache and builds run with
  `SQLX_OFFLINE=true`. A `just sqlx-prepare` task (a script in
  `nix/tasks.nix`) creates a scratch database from the migrations and
  refreshes the cache; CI fails when the cache is stale
  (`cargo sqlx prepare --check`).
- **musl:** sqlx compiles SQLite from its C source. The static musl build of
  the server must keep working, which is checked before anything else lands.
- **SQLite settings:** WAL journal, `foreign_keys = ON`, a busy timeout, one
  writer. The server already serializes every write through global mutexes,
  so a single writer costs nothing.
- **Locks stay in memory.** A lock is a lease (proposal
  [0004](0004-locking-and-collab.md)); losing them on restart is still fine.
- **Ids:** every row has an internal id. Internal ids never appear in URLs.

The main tables, as a sketch (columns abbreviated):

| Table | Holds |
| ----- | ----- |
| `users` | handle, display name, optional email, `is_admin`, `is_guest`, `deactivated_at` |
| `groups` | handle, display name, default member role |
| `group_members` | group, user, role (`owner` or `member`) |
| `identities` | user, provider, subject (the provider's stable user id) |
| `password_credentials` | user, argon2id hash |
| `sessions` | hash of the cookie token, user, created, last seen, expiry |
| `access_tokens` | hash, user, name, scope (`read` or `write`), last used, expiry, revoked |
| `projects` | namespace (user or group), slug, name, visibility, head revision, `deleted_at` |
| `project_redirects` | old namespace and slug, project |
| `project_members` | project, user or group, role |
| `blobs` | SHA-256 of the content, content |
| `revisions` | project, number, author, session or token, via, agent flag, edit hold, label, created |
| `revision_files` | revision, path, blob (empty for a directory) |
| `baselines` | project, name, description, revision, author, created |
| `events` | the audit trail (see [Audit trail and activity](#audit-trail-and-activity)) |
| `threads`, `comments` | discussion threads on views |
| `notifications` | recipient, event, read flag |
| `embed_links` | hash of the token, project, view, revision or baseline, creator, expiry, revoked |
| `instance_settings` | key, value |

### Accounts and sessions

- **Users** have a handle (used in URLs and for @mentions), a display name, an
  optional email and an instance admin flag.
- **Identities** link a user to a login provider: provider name plus the
  provider's subject. One person can link several logins.
- **Sessions** are server-side. The cookie (`rhizome_session`, `HttpOnly`,
  `Secure`, `SameSite=Lax`) holds a random token; the database stores only its
  hash. Sessions expire after 30 days without use and can be revoked.
- **CSRF:** every mutating request must carry the `x-rhizome-csrf` header. The
  server sends no CORS headers, so another site cannot add it.
- **Personal access tokens** are for MCP clients and scripts. They are sent as
  `Authorization: Bearer rhz_pat_…`, scoped `read` or `write`, and stored as a
  hash with a name, last use and optional expiry.
- **Guests:** a visitor without a session gets a guest account silently, the
  first time they edit, create something or comment. Guests are real accounts:
  their work is credited to them, they can create projects, groups and access
  tokens, and they can later claim the account by linking a login.
- **The lock holder is the session**, not the username (the `user#tabId` idea
  from 0004). Two tabs of the same person, or a person and their agent, hold
  locks separately, so a tab reloads when the agent edits. Folder mode has no
  accounts: its sessions live in memory and carry today's display name chosen
  in the browser.
- **Deactivation:** a deactivated account cannot sign in, and its sessions,
  access tokens and embed links stop working immediately. Nothing is erased or
  anonymized: the name stays everywhere (activity, threads, member lists, the
  lock popup) with a "deactivated" badge. An admin can reactivate it.
- **The first admin** claims the instance through a one-time setup link that
  the server prints to its log on first start, while no admin exists
  (`fly logs` on Fly). `rhizome users add --admin` does the same from the
  command line, for scripts.
- **MCP identity:** MCP clients authenticate with an access token. Their edits
  are credited to the token's owner, marked as agent edits and labelled with
  the client name from the MCP `initialize` request ("Mateusz via
  claude-code"). The hardcoded `AI` user goes away in database mode. Without a
  token, MCP can read what an anonymous visitor can read and cannot write.

### Groups and namespaces

- Users and groups share one namespace of handles, like users and
  organisations on GitHub, so a handle is unique across both. Handles that
  collide with routes or modes (`local`, `new`, `settings`, `admin`) are
  reserved.
- Every project lives in a namespace, and its slug (derived from its name, as
  today) is unique within that namespace. URLs always use slugs:

  ```text
  /projects/mateusz/drone/modeling/drone
  /projects/some-organisation/car/overview
  /projects/mateusz                          # the projects in that namespace you can see
  ```

- MCP project ids become `<namespace>/<slug>`, for example `mateusz/drone`.
- Renaming a project, a group or a user, or moving a project to another
  namespace, records the old address in `project_redirects`, so old links and
  embeds keep working.
- **Group roles:** `owner` (manages members and settings, creates and deletes
  group projects) and `member`. On the group's projects, members get the
  group's default role (Editor unless the group lowers it to Viewer) and group
  owners are project Owners.
- Any project can also add individual people or whole groups as members.
  Groups do not nest.
- Folder and browser-only modes have no accounts, so their projects live in a
  fixed `local` namespace (`/projects/local/drone`). All modes share one URL
  shape.

### Permissions

Three project roles:

| Role | Can |
| ---- | --- |
| **Viewer** | read, export, browse history, comment |
| **Editor** | everything a Viewer can, plus edit (only Editors take the lock), create baselines and embed links |
| **Owner** | everything an Editor can, plus manage members, change visibility, rename, transfer, delete and restore the project, delete baselines |

- A person's effective role is the highest of their direct grant, their
  groups' grants and their role in the owning group (or Owner, when the project
  is in their own namespace).
- **Visibility:** `private` (members only), `internal` (every signed-in
  account, guests included, can view) and `public` (anyone can view; anonymous
  visitors cannot comment).
- **Instance roles:** admin and member. Admins manage instance settings and
  users and can see every project.
- One `authorize(actor, project, action)` check sits in the storage layer and
  is used by both HTTP and MCP, so the two cannot drift apart.

### A default deployment that just works

Out of the box the instance is open, like today:

- `rhizome web` creates the database on first start.
- Guests are on: visitors edit without signing in.
- New projects are `public`, so anyone can look around without an account.
- Anyone, guests included, can create projects and groups.

An admin closes the instance later, from an admin page: turn guests off,
change the default visibility, decide who may create groups, turn login
providers on, turn embed links off. These settings live in
`instance_settings`, so none of them needs a redeploy.

### Login providers

Every provider ends the same way: an identity linked to a user, and a
server-side session. Several providers can be on at once; the login page
shows one entry per provider.

| Provider | Default | Notes |
| -------- | ------- | ----- |
| `guest` | on | Anonymous account, created on first edit or comment. |
| `password` | off | argon2id hashes. Invites and password resets are links an admin creates and sends by hand. |
| `oidc` | off | Generic OpenID Connect (Keycloak, Authentik, Entra ID, Google, Okta, GitLab) through the `openidconnect` crate: authorization code with PKCE, issuer discovery, allowed email domains, optional mapping of a groups claim to Rhizome groups. SAML and LDAP go through an identity broker such as Keycloak. |
| `github` | off | GitHub OAuth app. |
| `proxy-header` | off | Trust a user header set by a reverse proxy (oauth2-proxy, Authelia, Cloudflare Access, Tailscale), only from configured proxy addresses. |

Full MCP authorization (Rhizome as an OAuth protected resource, as used by
hosted MCP connectors) comes later; until then MCP uses access tokens.

### History

- Every save creates a **revision**: the next number in the project, its
  author, how it was made (`web`, `mcp`, `cli`, `system`), the edit hold it
  belongs to and an optional label.
- Content is stored the way git stores it: each distinct file content is one
  row in `blobs`, keyed by its SHA-256, and each revision lists its files
  (`revision_files`). A save adds blobs only for files that changed. Models are
  small (the largest example, `apollo-11`, is 53 KB in total), so whole-file
  copies are fine; compression or thinning old autosaves can come later if
  size ever matters. Every revision is kept for now.
- **Compare-and-swap:** a project's `version` becomes its head revision
  number. Saves send `base_revision`; a save based on an older revision is
  refused with 409, exactly like today's content-hash check.
- **Edit holds:** the lock manager gives every lock hold an id, and every
  revision records it. The activity feed groups revisions by hold, so one
  editing session reads as one entry.
- **Restore** adds a new revision with the old content. History is never
  rewritten.
- **Deleting a project** is a soft delete: the project moves to a trash its
  Owners can restore it from, and the slug stays reserved until it is purged.
- **Op replay** is not used for history: view, doc and raw HCL edits are not
  ops, and what an op does changes between core versions.

**Browsing history:**

- A **History** page lists edit holds, newest first, with their author,
  time and summary, and expands into single revisions.
- Every project page opens read-only at a past state with
  `?revision=318` or `?baseline=pdr`, reusing the read-only mode followers
  already get, so Overview, Modeling, Explore, Inventory, Interfaces and Code
  all work at any point in time. A banner names the revision and offers
  "Back to latest" and "Restore".
- **Diffs:** the Code page compares two revisions in Monaco's diff editor.
  The model diff (below) lists what changed in model terms.
- **MCP:** read tools take an optional `revision` or `baseline` argument, and
  `list_revisions` and `list_baselines` tools list them.
- Later: export a project's history as a git repository, one commit per edit
  hold with real authors and dates.

### Baselines

A baseline is a named, frozen revision, such as "PDR baseline" at revision
318, matching the review baselines of MBSE work (SRR, PDR, CDR).

- A baseline has a name, a slug, a description and the revision it pins. It
  cannot be changed after it is created; Editors create baselines and Owners
  delete them.
- The History page shows baselines as markers. "Compare with baseline" diffs
  any revision, the head included, against one.
- Every page opens read-only at a baseline (`?baseline=pdr`).
- Embed links and exports can pin to a baseline, so a review document keeps
  showing the reviewed state while the model moves on.

### Audit trail and activity

One append-only `events` table records everything that happens on the
instance:

| Column | Meaning |
| ------ | ------- |
| `id`, `at` | order and UTC time |
| `actor` | the user, or none for the system |
| `session` / `token` | which session or access token acted |
| `via` | `web`, `mcp`, `cli` or `system` |
| `agent`, `client` | whether an agent acted, and the client's name |
| `project` / `group` | what it happened to, if anything |
| `revision` | the revision it created, if any |
| `kind` | for example `project.saved`, `project.renamed`, `baseline.created`, `thread.created`, `member.role_changed`, `auth.login`, `token.created`, `user.deactivated` |
| `payload` | kind-specific details, as JSON |

Three example rows (names shown in place of ids):

```json
{ "id": 1042, "at": "2026-12-13T14:03:11.482Z",
  "actor": "mateusz", "session": "s_9f2c", "via": "web", "agent": false,
  "project": "mateusz/drone", "revision": 318,
  "kind": "project.saved",
  "payload": { "label": "Rename component",
    "actions": [{ "op": "rename_component", "path": "battery", "newLabel": "power-pack" }],
    "files": { "changed": ["main.hcl"], "moved": { "docs/battery.md": "docs/power-pack.md" } } } }

{ "id": 1043, "at": "2026-12-13T14:07:40.019Z",
  "actor": "mateusz", "token": "claude-code-laptop", "via": "mcp", "agent": true,
  "client": "claude-code",
  "project": "mateusz/drone", "revision": 319,
  "kind": "project.saved",
  "payload": { "tool": "edit_file", "files": { "changed": ["docs/esc.md"] } } }

{ "id": 1044, "at": "2026-12-13T14:12:02.310Z",
  "actor": "anna", "session": "s_51ab", "via": "web", "agent": false,
  "project": "mateusz/drone", "revision": null,
  "kind": "thread.created",
  "payload": { "thread": 88, "view": "drone",
    "anchor": { "node": "quadcopter/drone/esc", "fx": 0.9, "fy": 0.1 },
    "atRevision": 319, "excerpt": "Is the BEC rated for the camera's peak draw?" } }
```

- **What changed, in model terms**, comes in two steps:
  1. The web save carries hints: the undo label, the core's `LoggedAction`s
     and the rename effects (see [Threads](#threads-on-views)). The server
     stores them in the event payload as the summary the feed shows
     ("Mateusz renamed battery to power-pack").
  2. A `diff_models(before, after)` function in `rhizome-core` compares two
     resolved models (components, systems, connections, ports, protocols
     added, removed or changed). The server stores its result with each
     revision, so summaries no longer depend on the client and cover MCP
     file edits too. The same function powers the History page's model diff
     and a `rhizome diff` command for reviewing models in pull requests.
- **The activity feed** on a project's Overview groups saves by edit hold
  ("Mateusz edited drone: 14 changes, 10:02 to 10:19") and shows threads,
  baselines and membership changes in between.
- **Admins** see the instance-wide trail, including logins, failed logins,
  role changes, new tokens and deactivations.
- The application never updates or deletes rows in `events`.

### Threads on views

Discussion happens where people look at the system: on views. The spec
already calls view annotations "comments", so these are called **threads**
to keep the two apart. Threads live in the database, never in view files.

A thread belongs to one view (identified by its label, which is also its file
name) and is anchored one of three ways:

| Anchor | Stored as | Behavior |
| ------ | --------- | -------- |
| **Point** | `x`, `y` in canvas world units, like annotations | Stays put when things move. |
| **Node** | the node path (`quadcopter/drone/esc`) and the clicked spot as a fraction of the node's width and height (`fx`, `fy`) | Follows the node when it is moved or resized. |
| **Connection** | the connection's name within its system, the key a view's `connection` block uses | Sits on the drawn edge, projected connections included. |

- **Renames:** the rename engine already reports node and connection effects
  (`RenameEffect`), which re-key view files. The web sends them with the save
  and the server applies them to anchors in the same transaction. MCP renames
  apply them on the server directly. A renamed view file moves its threads
  through a rename hint in the same save.
- **Outdated threads:** when a node or connection leaves the view, or the view
  is deleted, its threads stay at their last position and are marked
  outdated. The server reads that position from the view file at an earlier
  revision.
- Each thread records the revision it was started on, so "show how it looked
  then" opens the view at that revision.
- A thread has one level of replies, can be resolved and reopened, and uses
  Markdown. Editing and deleting comments are recorded as events.
- A side panel lists the threads of the open view, and another lists every
  thread of the project, so threads of deleted views stay reachable.
- Pins show on Modeling and Explore behind a toolbar toggle. Embeds do not
  show them.
- @mentions work for users and groups (a group mention notifies its members).
- Commenting does not take the project lock, so people can discuss while
  someone else edits.
- Threads exist only in database mode.

### Notifications

- Mentions, replies in your threads, invites and role changes create rows in
  `notifications`, shown in an in-app inbox behind a bell in the navbar.
- There is no email. A single `send_email(to, subject, body)` function is the
  placeholder: it writes a log line with `tracing` and sends nothing, and adds
  no dependency. Invites and password resets are links an admin copies and
  sends by hand.

### Embed links

An embed is Rhizome in an iframe on another site, such as a Confluence page.
There the browser treats Rhizome as a third party: the `SameSite=Lax` session
cookie is not sent, Safari and Firefox block or partition third-party cookies
anyway, and identity providers refuse to show their login pages inside
frames. Without help, the iframe loads as an anonymous visitor and only public
projects render.

**Embed links** (anyone with the link can view):

1. On a view, an Editor or Owner creates an embed link and chooses what it
   shows: the latest state, or a baseline. An expiry date is optional.
2. The server creates a random token and stores only its hash, with the
   project, the view, the pinned revision or baseline, the creator and the
   expiry.
3. The link carries the token after `#`:

   ```text
   https://rhizome.example.com/projects/mateusz/drone/embed/drone#share=rhz_share_k3J9…
   ```

   Browsers never send the fragment to the server, so the token stays out of
   access logs and `Referer` headers. The embed page reads it and sends it as
   `Authorization: Bearer rhz_share_…` with its API calls. No cookie is
   involved, so third-party cookie blocking does not matter.
4. The token reads only what the view needs: `main.hcl` and that view's file,
   at the pinned revision. It cannot read other views, docs or threads, and it
   cannot write.
5. The link stops working when it is revoked, when it expires, or when its
   creator loses access to the project or is deactivated. Creating and
   revoking links are events, the last use is tracked, and an admin can turn
   embed links off for the instance.

The browser compiles the model itself, so anyone with the link can read all of
`main.hcl` in the browser's developer tools, not only what the view draws.
Rendering views to SVG on the server would close that gap; Rhizome cannot do
that today (see [Open questions](#open-questions)).

**Signed-in embeds** (only people with access can view) come later. The iframe
shows a "View in Rhizome" button that calls the browser's Storage Access API,
which lets the iframe use the Rhizome session cookie (the cookie then has to
be `SameSite=None`). A viewer who is not signed in gets Rhizome's login in a
popup; then the iframe loads with their own permissions.

### Frontend API

The web app keeps applying ops and undo locally through WASM and saving whole
project trees with compare-and-swap. The locks keep their protocol, with the
session as the holder. Four existing contracts change:

- **Identity:** a session cookie replaces `x-rhizome-user`, with
  `GET /api/me` and the login and logout routes. Mutating requests carry
  `x-rhizome-csrf`.
- **Loading:** `GET /api/vfs` is removed. The project list and each project's
  files are loaded separately. `ProjectStore` (`web/src/vfs/store.ts`) is
  already per project, so a new server store implements it directly instead
  of going through the whole-blob `VfsBackend`.
- **Rename:** `PATCH` on the project replaces delete plus create, so the
  project keeps its history, threads and members.
- **Version:** the project version is the head revision number.

Endpoints (`{p}` is `{namespace}/{slug}`; the folder column marks what folder
mode answers, always under the `local` namespace):

| Endpoint | Purpose | Folder |
| -------- | ------- | ------ |
| `GET /api/instance` | mode, features, login providers | yes |
| `GET /api/me` | the current account, or anonymous | yes |
| `GET /auth/{provider}/login`, `GET /auth/{provider}/callback`, `POST /api/auth/password`, `POST /api/auth/logout`, `POST /api/setup` | sign in and out, claim the first admin | |
| `GET /api/projects?namespace=&q=` | projects you can see, with your role and lock state | yes |
| `POST /api/projects` | create a project in a namespace | yes |
| `GET /api/projects/{p}` | metadata, role, head revision, lock | yes |
| `PATCH /api/projects/{p}` | rename, visibility, transfer | rename only |
| `DELETE /api/projects/{p}`, `POST /api/projects/{p}/restore` | soft delete, restore | delete only |
| `GET /api/projects/{p}/files?revision=&baseline=` | the file tree with contents | head only |
| `PUT /api/projects/{p}/files` | save: `base_revision`, `files`, optional `hints` | yes |
| `GET /api/projects/{p}/state` | head revision, lock, thread and activity cursors | yes |
| `POST /api/projects/{p}/lock`, `…/heartbeat`, `…/release` | locks, as in 0004 | yes |
| `GET /api/projects/{p}/revisions`, `GET …/revisions/{n}`, `POST …/revisions/{n}/restore` | history | |
| `GET`, `POST /api/projects/{p}/baselines`, `DELETE …/baselines/{slug}` | baselines | |
| `GET /api/projects/{p}/activity` | the project's activity feed | |
| `GET`, `POST /api/projects/{p}/threads`, `POST …/threads/{id}/comments`, `PATCH …/threads/{id}`, `PATCH`, `DELETE …/comments/{id}` | threads | |
| `GET`, `PUT`, `DELETE /api/projects/{p}/members` | project members | |
| `GET`, `POST`, `DELETE /api/projects/{p}/embed-links` | embed links | |
| `GET`, `POST /api/groups`, `GET`, `PATCH /api/groups/{handle}`, `…/members` | groups | |
| `GET /api/handles?q=` | users and groups, for mentions and member pickers | |
| `GET`, `POST`, `DELETE /api/me/tokens`, `GET`, `PATCH /api/me/notifications` | access tokens, inbox | |
| `/api/admin/settings`, `/api/admin/users`, `/api/admin/events` | instance settings, users, audit trail | |

- The save's `hints` carry the undo label, the `LoggedAction`s, the rename
  effects and view file renames.
- The open project keeps polling `GET …/state`, which grows cursors for
  threads and activity so one poll says what changed. Server-sent events can
  replace polling later behind the same state shape.
- MCP tools follow the same changes: namespaced project ids, `authorize` on
  every call, access tokens in database mode, and the `revision` and
  `baseline` arguments on reads.

## Diagnostics

None.

## Scoring and views

No change. The view format is unchanged: threads, baselines and embed links
live in the database, never in `.hcl` files.

## Compatibility

- `.hcl` files and canonical output do not change.
- **No data migration:** a database-mode instance starts empty. Existing data
  dirs keep working in folder mode.
- **URLs change** from `/projects/<slug>` to `/projects/<namespace>/<slug>` in
  every mode (`local` in folder and browser-only modes). Old links are not
  redirected.
- The web app and the server change together, as in 0004: `GET /api/vfs` and
  the `x-rhizome-user` header are removed, MCP project ids gain the namespace,
  and the project version becomes a revision number.

## Alternatives

- **Plain files on disk, with SQLite only for metadata:** keeps the data dir
  git-friendly, but history needs copies of the content anyway, a save spans
  two stores without one transaction, and edits made outside the app bypass
  permissions and the audit trail. Folder mode keeps the plain-files workflow
  where it matters: local editing.
- **A git repository per project for history:** browsable with standard tools,
  but a commit per autosave, repository locking, and a database still needed
  for users, permissions and threads. Exporting history to git covers the
  useful part.
- **Event sourcing (replaying ops):** rejected, because not every edit is an
  op and op behavior changes between core versions.
- **`rusqlite`:** synchronous and needs no query cache at build time, but
  `sqlx` was chosen for async access, its pool, embedded migrations and
  compile-time checked queries.
- **Importing existing data dirs into the database:** not needed at this
  stage of the project.
- **JWT sessions:** rejected in favor of server-side sessions, which can be
  revoked and need no key management on a single server.
- **Global slugs (`/projects/drone`):** simpler, but names collide between
  people and teams. Per-namespace slugs, like GitHub, let users and groups own
  projects.
- **Threads anchored to model entities** (a component everywhere it appears):
  rejected, because discussion happens on diagrams; anchors are per view.
- **Anonymizing deactivated accounts:** rejected; deactivated accounts keep
  their name with a badge.
- **Sending email through SMTP:** deferred; the in-app inbox and a logging
  placeholder come first.
- **Several machines with replicated SQLite (LiteFS):** not needed; the
  instance runs on one machine, as it already does because of its volume.

## Open questions

- Should old autosaves be thinned to one revision per edit hold after some
  time, and should blobs be compressed, once database size matters?
- Should the server render views to SVG, so an embed link can show a view
  without sending the whole model to the browser?
- Is a separate Commenter role (read and comment, but not edit) needed next
  to Viewer?
- When does full MCP authorization replace access tokens for MCP clients?
- Live multi-editor collaboration stays out of scope: one editor per project
  at a time, as in 0004.

## Implementation

The work is split into ordered tasks in `TASKS/TODO.md` (all prefixed
"0007"):

1. Server modes and the per-project API, in folder mode.
2. Database mode with SQLite and revisions.
3. Accounts, sessions, guests and access tokens.
4. Groups, namespaces and permissions.
5. Audit trail and activity feed.
6. History browsing and baselines.
7. Threads on views and notifications.
8. Embed links.
9. Login providers and the admin page.
10. Model diff.

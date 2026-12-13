# CLI Interface

## Binary name

`rhizome` (not `mbse` as in the original spec draft — matches the crate name).

## Usage

```
rhizome <command> [options] [path]
```

`path` defaults to `.` (current directory). `path` must be a project root, i.e. contain a `main.hcl` (see [Project Discovery](../SPEC.md#11-project-discovery)); there is no recursive or upward search. `main.hcl`, the view definition files (`views/*.hcl`) and component docs (`docs/*.md`) are compiled; other `.hcl` files are ignored. Without a `main.hcl` the command fails with an error.

`rhizome lsp` serves the same project: its root is the workspace folder, and it stays inactive (answering with empty diagnostics) until that folder contains `main.hcl`; buffers of files that are not part of the project are ignored.

---

## Commands

| Command | Description                                                                 | Exit code                       |
| ------- | --------------------------------------------------------------------------- | ------------------------------- |
| `check` | Parse project `.hcl` files (`main.hcl`, view files), validate, print errors/warnings. | `0` if no errors, `1` otherwise |
| `score` | Run `check`, then print the completion report.                              | `0` if no errors, `1` otherwise |
| `build` | Run `check` + `score` in sequence. Default when no command given.           | `0` if no errors, `1` otherwise |
| `fmt`   | Canonically format the model `.hcl` files in place (or verify with `--check`). | `0` on success, `1` if files need formatting (with `--check`) or on error |
| `watch` | Run `build`, then re-run on `.hcl` file changes.                            | `0` on clean exit (Ctrl-C)      |
| `web`   | Serve the web editor over HTTP (frontend + VFS persistence API).            | `0` on clean shutdown, `1` on error |

Each of `check`, `score`, `build` is a superset of the previous — `build` does
everything. Early abort on errors: if `check` finds errors, `score` is skipped.

---

## `web` — Web Server

```
rhizome web [--addr ADDR] [--folder DIR | --data-dir DIR]
```

Starts an HTTP server (axum) that serves the compiled web frontend and stores
its projects. The server embeds the frontend at compile time (via
`rhizome-server`'s `build.rs`), so the `rhizome` binary is fully
self-contained.

| Flag         | Env var            | Default          | Description                                                                 |
| ------------ | ------------------ | ---------------- | --------------------------------------------------------------------------- |
| `--addr`     | `RHIZOME_ADDR`     | `127.0.0.1:3000` | Address to bind the HTTP server to                                          |
| `--folder`   |                    |                  | Serve this directory in folder mode. Takes precedence over `--data-dir`     |
| `--data-dir` | `RHIZOME_DATA_DIR` | `rhizome-data`   | Directory holding one sub-directory per project, served in folder mode too |

**Folder mode** serves a directory that holds one plain sub-directory per
project (`main.hcl`, `views/`, `docs/`), so the same files can be edited on
disk and in the browser at the same time. Its projects all live in the `local`
namespace: a project's id is `local/<slug>`, where the slug is the name of its
directory. Other namespaces answer 404.

**Sessions.** Folder mode has no accounts. The first request that changes
something gets a session cookie (`rhizome_session`, `HttpOnly`,
`SameSite=Lax`, 30 days); reads never create one. Each request of the web app
also sends `x-rhizome-tab` (an id the tab keeps for its lifetime) and
`x-rhizome-name` (the display name chosen in the browser, percent-encoded).
A project lock belongs to the session plus the tab, so two tabs of one browser
contend like two people; other people see the display name.

The server exposes the routes below. The project routes that take a body
(`PATCH` and `PUT`) take JSON and require `Content-Type: application/json`
(415 otherwise); a body that is not the expected JSON is refused with 400.

- `GET /healthz` — liveness probe, returns `ok`
- `GET /api/instance` — `{ mode, features, loginProviders }`. `mode` is
  `folder`; the lists are empty until accounts exist. The web app reads it at
  start-up and treats no answer as browser-only mode.
- `GET /api/me` — `{ user, displayName }`. `user` is `null` in folder mode and
  `displayName` is the last name the session sent, if any.
- `GET /api/projects` — every project, as `{ projects: [...] }`. Each entry
  is `{ id, namespace, slug, name, createdAt, updatedAt }` (`id` is
  `namespace/slug`) plus its lock state: `lockedBy` (the holder's display name
  or `null`), `lockExpiresAt` while held, and `lockedByYou`. No file contents.
- `GET /api/projects/{namespace}/{slug}` — one project's entry with its
  content-hash `version` and lock state, 404 when there is none.
- `PATCH /api/projects/{namespace}/{slug}` — rename the project (`{ name }`).
  The server derives the new slug from the name and moves the project's
  directory as a whole, so hidden files such as `.git` go along, and answers
  the new entry. A taken address is refused with 409 `{ exists }`, a lock held
  elsewhere (on either address) with 409 naming the holder, and a name with no
  letters or digits with 400.
- `DELETE /api/projects/{namespace}/{slug}` — remove the project's directory
  (lock taken first, then freed), so one client can never delete another's
  projects.
- `GET /api/projects/{namespace}/{slug}/files` — the project's tree:
  `{ project, version, files: [{ path, content?, updatedAt? }] }`, paths
  project-relative, directories without `content`.
- `PUT /api/projects/{namespace}/{slug}/files` — replace the project's tree
  (`{ base_version?, files: [{ path, content? }] }`), creating the project when
  needed. The lock is taken first (free projects auto-acquire); a stale
  `base_version` is refused with 409 and the current version; only this
  project's directory is ever touched.
- `GET /api/projects/{namespace}/{slug}/state` — the project's content-hash
  version plus who holds its lock (`lockedBy`, `lockExpiresAt`) and whether
  that is the calling tab (`lockedByYou`). Watchers poll this to follow the
  editor.
- `POST /api/projects/{namespace}/{slug}/lock` — take (or renew) the project's
  lock for the calling tab. Held by someone else, the edit is refused with 409
  naming the holder.
- `POST /api/projects/{namespace}/{slug}/heartbeat` — renew the lease without
  touching the idle timer. Not held by this tab, the client must re-acquire
  (409).
- `POST /api/projects/{namespace}/{slug}/release` — free the project when the
  calling tab holds it (a closing tab's goodbye). Anyone else's live lock is
  left alone (409); releasing a free project is a no-op (204).
- `/mcp` — the MCP server. Its project ids are the same `local/<slug>`, and each
  MCP session holds locks on its own, shown as `AI`.
- `GET /*` — the embedded SPA frontend (falls back to the shell for client-side
  routes)

No authentication is implemented — the server assumes a trusted, public
environment.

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
  }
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
check → parse_all → merge → resolve (with validation) → filter by warning level
score → check + compute_scores + print_report
build → check + score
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

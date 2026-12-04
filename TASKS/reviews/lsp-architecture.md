# Architecture review: `rhizome lsp` (December 2026)

Scope: `crates/rhizome-lsp` (≈1.8k lines, five features: diagnostics, hover,
formatting, document symbols, go to definition), its CLI entry
(`rhizome lsp`, `crates/rhizome-cli/src/cli.rs`) and the Code page's
diagnostics (`web/src/diagnosticMarkers.ts`, `web/src/diagnosticHover.ts`,
`CodePage.svelte`).

## Verdict

The basic split is right. `rhizome-lsp` is a thin adapter: it contains no
parsing, resolution or validation and only calls `rhizome-core`. Go to
definition follows the model's resolved ids instead of resolving names
again. Positions are counted in UTF-16 throughout, and the crate meets the
workspace's strict lints with no panics. The problems are in the server
around that core: two lifecycle bugs (fixed in this review), a public API
far wider than it needs to be, every request recompiling the whole project
from disk, and diagnostic presentation written twice, once in Rust and once
in TypeScript, kept in step only by comments that say "mirrors".

## Fixed in this review

1. **Fixed diagnostics in files the editor did not have open never
   cleared.** `publish_all` published to open files plus files that
   currently had diagnostics. A closed file that had an error (for example a
   view naming a system that `main.hcl` did not define) kept that error in
   the client's problem list after the cause was fixed, because nothing
   published an empty list for it. The server now remembers which files it
   last published diagnostics for and publishes those again, empty if
   needed. Test: `server::tests::fixed_diagnostics_clear_in_files_that_are_not_open`.
2. **`rhizome lsp` did not exit after `shutdown` + `exit`.**
   `run_stdio_server` joined the I/O threads while it still held the
   `Connection`. The writer thread only ends once every sender is dropped, so
   the join never returned and editors had to kill the process. `serve` now
   takes the connection by value, so it is dropped before the join. Test:
   `lsp_exits_after_shutdown_and_exit` (spawns the real binary).
3. **Testability.** The message loop was tied to stdio. It is now
   `serve(Connection, WarningLevel)`, so tests drive it in memory through
   `Connection::memory()`. Before this, nothing tested the protocol layer
   itself, which is why both bugs went unnoticed.
4. **Idiom.** Session state (`connection`, `root`, `open`, `warning_level`,
   `published`) is now a `Server` struct; before, these were five loose
   arguments passed to every function. `publish_all` no longer clones every
   diagnostic to fit `diagnostics_for_file`'s slice signature. The `url`
   dependency is gone: `lsp_types::Url` already *is* `url::Url`, so turning
   it into a string and parsing it back did nothing.

## Findings left open (follow-up tasks in `TASKS/TODO.md`)

### Architecture

- **Presentation is duplicated across Rust and TypeScript, and the two
  copies have already drifted.** The Code page does not use the LSP. It
  compiles through WASM and maps diagnostics in `diagnosticMarkers.ts` and
  `diagnosticHover.ts`, which copy `rhizome_lsp::diagnostic_to_lsp` and
  `hover::hover_markdown`. They already disagree: the LSP anchors a
  diagnostic with no line at the top of its file (an E016 for an empty view
  file, for example), while the web skips it (`diagnostic.line == null →
  continue`). Using WASM for the browser is the right call, since it needs
  no server and works offline. But the rules (hover markdown, where a
  diagnostic with no line goes, the severity mapping) belong in one Rust
  place, `rhizome-core` (e.g. `Diagnostic::hover_markdown`, `Diagnostic::anchor_line`),
  exported through `DiagnosticJS`.
- **Three copies of project discovery.** `sources_with_overlay` (LSP),
  `load_sources` (CLI) and `rhizome-book/src/project.rs` each walk
  `main.hcl` + `views/` + `docs/` themselves, with comments promising they
  match. `rhizome-core` already owns `is_project_source`. It should also own
  the walk (e.g. `project_files(root) -> Vec<PathBuf>`). The LSP can then
  apply its open buffers on top, and the CLI can turn read errors into
  diagnostics.
- **No caching: every request recompiles the project from disk.** `hover`
  and `definition` each walk the disk, read every file and compile the whole
  project, and so does every `didChange` (every keystroke under full sync).
  All of it runs on the single message thread, so a slow compile delays
  everything after it. Keep the last `CompileResult` in `Server`, clear it
  only when the open buffers change or a save arrives, and handle only the
  latest of several queued `didChange`s for a buffer.
- **Files changed outside the editor are not noticed.** The server does not
  register `workspace/didChangeWatchedFiles`. A view written by the web app,
  or a `git checkout`, only shows up after the next editor event.

### Idiomatic Rust / protocol

- **Public API much wider than needed.** Every module and helper is `pub`
  (`file_lines`, `line_text_at`, `utf16_len`, `group_diagnostics_by_file`,
  `diagnostics_for_file`, which is now only used by tests, …). The only
  outside caller is `rhizome-cli`, which calls `server::run_stdio_server`.
  Making the rest `pub(crate)` lets the `unreachable_pub` and dead-code lints
  catch leftovers. `diagnostic_to_lsp`'s hand-built zero range is just
  `Range::default()`.
- **Methods are dispatched by matching strings.** `match method.as_str()`
  with string literals plus `parse_params::<T>` repeats what `lsp_types`
  already encodes (`request::HoverRequest::METHOD`, `Params`, `Result`). A
  small generic `on::<R: lsp_types::request::Request>(handler)` dispatcher,
  like rust-analyzer's `RequestDispatcher`, would type the params and the
  result and remove the name strings.
- **Malformed params return `null`.** A request whose params do not
  deserialize gets a `null` result, which the client reads as "nothing
  here". JSON-RPC expects `InvalidParams` (`-32602`).
  `lsp_server::Response::new_err` takes the code directly, so the
  hand-written `METHOD_NOT_FOUND_CODE` response can use it too.
- **Text is read and split more often than needed.** `file_lines` reads a
  file into a `Vec<String>`. `definition_at` then joins the lines back with
  `"\n"` before parsing, which drops `\r` and the final newline, and
  formatting reads the same buffer twice (`format_document`, then
  `buffer_or_disk`). One `fn text(&self, path) -> Option<Cow<str>>` on
  `Server` covers all of it. `format.rs` also filters out view sources
  before calling `canonical_model_text`, which already does that.
- **Hover shows only the first diagnostic on a line.** When a line has
  several, hover should list them all.
- **`lsp-server` logs through `log`, which nothing records.** Its own
  messages (for example "sending message") never reach the tracing
  subscriber. Adding `tracing-log`'s `LogTracer` in the CLI would bridge
  them.
- **Path identity.** Paths are compared byte for byte. If the workspace URI
  goes through a symlink (macOS `/tmp` → `/private/tmp`, for example) and
  the editor's `didOpen` URIs are canonical, a buffer never matches its
  project file. Canonicalizing `root` and incoming paths once fixes this.
  Diagnostic file names also pass through `display().to_string()`, which
  loses non-UTF-8 paths.

### Fine as is

- Full text sync and whole-line ranges are a reasonable v0, and SPEC/cli.md
  describes them.
- Pinning `lsp-types` 0.94 is fine: 0.97 replaces `Url` with `Uri`, which
  churns every signature and adds nothing yet.
- Tracing already goes to stderr (`main.rs`), so it cannot corrupt the
  stdio protocol stream.

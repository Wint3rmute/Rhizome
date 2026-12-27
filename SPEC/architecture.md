# Architecture

## Workspace Layout

The repository root is a Cargo workspace. All crates live under `crates/`.

```
rhizome/
  Cargo.toml          # workspace root
  crates/
    rhizome-core/       # model compiler — pure library, no I/O
    rhizome-render/     # draws views and breakdowns, as SVG and PNG too — pure library, no I/O
    rhizome-cli/        # CLI frontend (the `rhizome` binary: check/score/build/fmt/watch/render/web)
    rhizome-wasm/       # WebAssembly bindings (browser / Node.js frontend)
    rhizome-server/     # HTTP server library (used by `rhizome web`)
    rhizome-book/       # mdBook preprocessor
    …                 # additional frontends (LSP, …) may be added here
  web/                # Rhizome Web application
  examples/           # example system used for demoing and internal tests
  SPEC.md
  TASKS/
    TODO.md           # ordered implementation tasks
    FINISHED.md       # completed tasks (most recent first)
```

---

## `rhizome-core`

Pure library crate. No `std::fs`, no `std::env`, no terminal or rendering
dependencies.

### Public API

```rust
/// A single source file supplied by the frontend.
pub struct Source {
    pub filename: String,
    pub content:  String,
}

/// The result of compiling a set of sources.
pub struct CompileResult {
    /// Fully resolved model; `None` when hard errors prevent resolution.
    pub model:       Option<Model>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Compile a slice of source files into a resolved model.
pub fn compile(sources: &[Source]) -> CompileResult;

/// Compute the completion score for a resolved model.
pub fn score(model: &Model) -> ScoreReport;
```

`ViewScope::new(&model, &view)` answers what a view shows of a model: the
components it places, and where each connection starts and ends (see
[view-rendering.md](view-rendering.md)). Every drawing and the checks of Flow
highlights ([W027](diagnostics/W027.md)) use it.

### Invariants

- **No I/O** — must not perform any filesystem or network access.
- **`serde` on all public types** — `Model`, `Diagnostic`, `ScoreReport`, and
  all related structs derive `Serialize` and `Deserialize` so frontends can
  serialise results (JSON output, IPC, storage) without extra conversion.
- **`Clone`, `Debug` on all public types** — frontends may need to hold multiple
  snapshots of the model simultaneously (e.g. the Frontend keeping the last valid)
- **Stable error codes** — `Diagnostic.code` strings (every code documented
  under [`SPEC/diagnostics/`](diagnostics/)) are part of the public API. Changing or renumbering them is a
  breaking change.

---

## `rhizome-render`

Pure library crate that draws views (see [view-rendering.md](view-rendering.md))
and [connection breakdowns](frontend.md#connection-breakdown):

- `Scene::of_view(&model, &view)` is what a view shows: boxes, ports,
  connections and notes.
- `Breakdown::new(&model, connection)` is what realizes a connection, layer by
  layer. `Breakdown::sheet(selected, layers, area)` is the scene for a page of
  that size, and `Breakdown::scene(selected, layers)` the one without a page.
- `Drawing::of(&scene)` is where all of it goes: lines, arrowheads, name tags
  and labels.
- `Picture::new(title, &drawing, look)` is an SVG document, and
  `Picture::png(scale)` the same as a PNG file.

`Picture` needs fonts, icons and a rasterizer, so it is behind the feature
`pictures`. `rhizome-cli` turns that on for [`rhizome render`](cli.md#render--diagrams-as-pictures).

The web app gets its scenes from this crate (`view_scene` and `breakdown_sheet`
in `rhizome-wasm`), and is to draw with it too. Until then it has its own
`Drawing::of` in TypeScript, and a change to one side needs the same change on
the other.
`web/src/routes/projects/[namespace]/[project]/modeling/rustDrawing.test.ts`
compares both on every view and breakdown of the examples and on random views.
Icons and theme colours come from the web app: `web/src/rustAssets.test.ts`
writes them to the crate's [`assets/`](../crates/rhizome-render/assets/README.md).

---

## Frontend Contract

A frontend is any crate that consumes `rhizome-core` to expose the model to a user
or automated process.

**Required behaviour:**

1. **Own all I/O** — discover, read, and (optionally) watch source files; write
   any generated output; manage stdin/stdout/stderr or the browser DOM.
2. **Supply sources** — assemble `Vec<Source>` and call `rhizome_core::compile`.
   Do not parse or validate HCL independently.
3. **Render diagnostics** — present `Vec<Diagnostic>` in a medium-appropriate
   form (coloured terminal lines, inline editor annotations, notifications,
   etc.).
4. **Do not duplicate logic** — if behaviour needed by a frontend is missing
   from `rhizome-core`, add it there instead of implementing it in
   the frontend. In particular, model writes must go through
   `rhizome-core::mutate_to_hcl` (via the `apply_model_op` WASM binding):
   frontends send a declarative op and persist the returned canonical HCL,
   never hand-emit model HCL themselves.

**CLI-specific notes** (`rhizome-cli`):

- Discovers `.hcl` files via `walkdir`, reads them, calls `compile`, then
  formats and prints diagnostics.
- Exit code 0 when no errors; non-zero otherwise. With `--strict`, warnings also
  produce a non-zero exit.
- All model logic is delegated; `rhizome-cli` contains no parsing, validation,
  or scoring logic of its own.

See [frontend.md](frontend.md) for the web-frontend-specific notes
(`rhizome-wasm` + the SvelteKit app in `web/`).

**Wasm-specific notes** (`rhizome-wasm`):

- A thin `cdylib` crate that wraps `rhizome-core` with
  [`wasm-bindgen`](https://rustwasm.github.io/wasm-bindgen/) bindings.
- Exposes a single function —
  `compile_sources(sources: JsValue) -> Result<JsValue, JsError>` — that accepts
  a JS array of `{ filename, content }` objects and returns a native JS object
  matching `CompileResult`.
- Serialisation between Rust and JS is handled by `serde-wasm-bindgen`; no JSON
  stringification is required on the JavaScript side.
- Built with `wasm-pack build --target web` (ES modules for browsers/Node) or
  `--target nodejs` (CommonJS). The `pkg/` output is a self-contained npm
  package including `.wasm`, JS bindings, and TypeScript type declarations.
- Contains no I/O of its own; callers supply HCL content as strings (read from
  disk, a text editor, etc.) and receive the compiled result back as a plain JS
  object.

---

## `rhizome-wasm`

WebAssembly frontend crate. Depends on `rhizome-core`. No I/O, no filesystem
access.

### Public API (JavaScript)

```ts
// ES module import after wasm-pack build --target web
import init, { compile_sources } from "./rhizome_wasm.js";

await init(); // loads and initialises the .wasm binary (--target web only)

const result = compile_sources([
  { filename: "project.hcl", content: "..." },
  { filename: "main.hcl", content: "..." },
]);
// result: { model: Model | null, diagnostics: Diagnostic[] }
```

### Building

```bash
# Browser / Node (ES modules)
wasm-pack build crates/rhizome-wasm --target web
```

Output lands in `crates/rhizome-wasm/pkg/` as a ready-to-publish npm package.

### Tests

The crate's tests run as wasm in Node. CI runs them on every change.

```bash
just test-wasm
```

# Web Frontend (`web/` directory)

Browser-based system modeler & explorer. Pure SPA — no API, no external backend.

## Stack

| Layer          | Technology                                    |
| -------------- | --------------------------------------------- |
| Runtime        | Node.js 24 (npm)                              |
| Language       | TypeScript                                    |
| UI framework   | Svelte 5                                      |
| Build tool     | Vite                                          |
| Visualisation  | Custom SVG renderer                           |
| Model compiler | `rhizome-wasm` (WASM build of `rhizome-core`) |

## Architecture

The frontend follows the same
[frontend contract](architecture.md#frontend-contract) as the CLI: all
model logic lives in `rhizome-core`, the frontend owns only I/O and presentation.

```
web/
├── package.json              # npm dependencies and scripts: dev, build, preview
├── package-lock.json         # locked dependency tree (`npm ci`)
├── vite.config.ts            # Svelte plugin + rhizome-wasm alias
├── index.html
└── src/                      # Source code
```

## WASM Integration

The `rhizome-wasm` package (built with `wasm-pack --target web`) is resolved via a
Vite alias pointing at `../crates/rhizome-wasm/pkg`.

### Typed bindings via wrapper structs

`rhizome-wasm` exposes **`#[wasm_bindgen]` wrapper structs** that convert from
`rhizome-core` types. Each wrapper has `#[wasm_bindgen(getter)]` methods for its
fields, so `wasm-pack` generates matching TypeScript class definitions with full
autocompletion — no manual `.d.ts` files needed.

Example — wrapping `rhizome_core::Diagnostic`:

```rust
// rhizome-wasm/src/lib.rs
#[derive(Clone)]
#[wasm_bindgen]
pub struct DiagnosticJS {
    code: String,
    message: String,
}

#[wasm_bindgen]
impl DiagnosticJS {
    // Getter makes the field visible in TypeScript definitions
    // and in JavaScript introspection (e.g. Object.keys, console.log).
    #[wasm_bindgen(getter)]
    pub fn code(&self) -> String { self.code.clone() }

    #[wasm_bindgen(getter)]
    pub fn message(&self) -> String { self.message.clone() }
}

impl From<&rhizome_core::Diagnostic> for DiagnosticJS {
    fn from(d: &rhizome_core::Diagnostic) -> Self {
        Self { code: d.code.code.to_string(), message: d.message.clone() }
    }
}
```

`wasm-pack` then generates:

```typescript
// rhizome_wasm.d.ts (auto-generated)
export class DiagnosticJS {
  free(): void;
  readonly code: string;
  readonly message: string;
}
```

```
rhizome-core types              rhizome-wasm wrappers          TS (auto-generated)
─────────────────              ───────────────────          ───────────────────
Diagnostic          ──From──▸  DiagnosticJS                 class DiagnosticJS { code, message, … }
Component           ──From──▸  ComponentJS                  class ComponentJS  { label, full_name, … }
ScoreReport         ──From──▸  ScoreReportJS                class ScoreReportJS { overall_percentage, … }
CategoryScore       ──From──▸  CategoryScoreJS              class CategoryScoreJS { complete, partial, … }
```

`CompileResultJS` is the main entry point — an opaque class that holds the
compiled state and returns typed wrappers from its methods:

```rust
#[wasm_bindgen]
impl CompileResultJS {
    pub fn compile(sources: JsValue) -> Result<CompileResultJS, JsError>;
    pub fn has_model(&self) -> bool;
    pub fn diagnostics(&self) -> Vec<DiagnosticJS>;
    pub fn components(&self) -> Vec<ComponentJS>;
    pub fn score(&self) -> Option<ScoreReportJS>;
    pub fn error_count(&self) -> usize;
    pub fn warning_count(&self) -> usize;
}
```

### Design principles

- **`rhizome-core` has no wasm dependency** — all wasm-bindgen concerns stay in
  `rhizome-wasm`.
- **Wrappers use `From` conversions** — mechanical mapping, easy to extend.
- **Expose only what the frontend needs** — complex enums and internal IDs are
  flattened or omitted; more accessors are added as the frontend grows.
- **Arena IDs are plain `number` indices** — `ComponentId(3)` becomes `3` in TS,
  indexable into the corresponding array.

## Rendering Pipeline

1. User selects an example system (hardcoded HCL sources).
2. Sources are compiled via `rhizome-wasm` → `CompileResult`.
3. The resolved `Model` is fed to the layout engine, which positions components
   in a grid (non-leaf components expand to contain children).
4. For the active view, the renderer derives projected connections and projected
   ports from `Model` + `ViewDefinition` per view-rendering.md §6.2–§6.8 (nearest visible
   ancestor per endpoint, omission when unresolvable, original identity
   preserved) and then draws the scene: rectangles for components, lines with
   arrowheads for connections.
5. Pan/zoom via mouse drag and scroll wheel.
6. Hover hit-testing shows component details (full_name, tags, ports) in an
   overlay panel.
7. "Export SVG" serialises the current SVG DOM to a downloadable file.

## Drawing a connection

Dragging an arrow from one component to another opens the **New connection**
dialog. Every connection the editor creates has a port on each end: the dialog
creates the connection and both ports in one `connect_components` op, so the
gesture is a single undo step and a single entry in the action log.

Everything is prefilled, so Enter creates with the defaults; Esc cancels and
writes nothing.

| Field           | Default                                                                                                               |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| Connection name | `<from>-to-<to>`, made unique across the model; focused on open                                                       |
| Protocol        | none. A name that no protocol has yet creates an empty protocol                                                       |
| Port name       | `link-<other component>`, made unique within the component                                                            |
| Role            | unset                                                                                                                 |
| `external`      | `false` for a direct child of the connection's scope (siblings), `true` when the connection leaves a nested component |
| `required`      | `true` (the spec default)                                                                                             |

- A port name is neutral on purpose: a connection has no direction of its own
  (roles carry it, see view-rendering.md §6), so `to-<other>` would claim one.
- With a protocol that defines `roles`, each end offers those roles and the
  source and target start on the first and second one (`E009` otherwise). A
  protocol without roles shows "No roles defined". Without a protocol the role
  is free text.
- Defaults are computed once, when the dialog opens. They are not recomputed
  when another field changes, apart from the roles following the protocol.
- Ports are created on the component _definitions_ the instances are sourced
  from, so every instance of a definition gets the new port.
- A drag that starts or ends on an existing port dot keeps that port and
  creates one only for the other end.
- Any refusal (taken label, unknown component, …) leaves the model untouched
  and the dialog open.

## Deleting a connection

Both the connection inspector's button and the Connections sidebar trash open
the **Delete connection** dialog instead of a browser prompt. It names the
connection and both endpoints. Delete/Enter confirms and Esc cancels.

- Names are unique within a system (E001), not across systems. The dialog and
  the op address the connection the open view's system holds: the op carries
  its declaring `scopePath`. Without `scopePath` (older action-log dumps, MCP
  callers that omit it), `delete_connection_by_label` deletes the first
  connection with that name, searching systems and then definitions.

- **"Also remove ports on connected components"** is unchecked by default,
  because removing the ports is the destructive choice. The dialog lists the
  endpoint ports and marks each _Keep_ or _Used by <connections>_.
- Ports live on component _definitions_, so removing one affects every instance
  of that definition. Only a port no other connection uses is removable;
  otherwise the single `delete_connection_by_label` op (with `removePorts`) is
  refused and the dialog stays open with the reason.
- Connection and ports are one `delete_connection_by_label` op, so they are one
  undo step and one `delete_connection` entry in the action log. A successful
  removal shows a success toast: ``connection `name` removed!`` (the name is
  inline code).

## Renaming an instance

The Node Inspector's _Instance Name_ field renames a placed instance with one
`rename_instance` op, committed when the field loses focus.

- Views key a node by its component key (`system/instance/child`), so the
  rename changes the key of the instance and of every component below it,
  in every copy when the instance sits inside a reusable definition. The op
  finds them by comparing the model's component keys before and after the
  rename and reports them (`componentRenames`).
- The open view's per-node state (placement, size, port spots, shown ports,
  selection) is re-keyed in memory, and every other view file is rewritten
  with `rename_components_in_views`, so the nodes keep their layout
  everywhere.
- Model and view rewrites are one undo step. The MCP `rename_instance` tool
  re-keys every view file on disk.

## Renaming a component definition

A top-level definition (bare label, e.g. `motor`) is renamed with one
`rename_component` op (`path` is the bare label, `newLabel` the new one).
Like `rename_port`/`rename_connection`, it rewrites every reference as one
atomic step: each `instance` block whose `source` names the old definition
(in any system or any other definition) is re-pointed, and the `component`
block itself is relabeled.

- Placed instance keys (`system/instance/...`) do not change, so only bare
  definition nodes (`node "cpu"`) are re-keyed in views (one
  `ComponentRename` from the old bare label to the new one, via
  `rename_components_in_views`).
- Refuses an empty name, a name with `/`, or one another definition already
  uses (E000); an unknown definition, an unchanged name, or an instance path
  (use `rename_instance` for those) is an idle refusal.
- Model and view rewrites are one undo step. The MCP `rename_component` tool
  re-keys every view file on disk.
- In the Inventory, the definition's name field asks for confirmation first,
  with the same dialog as a system rename (see below): it lists the
  placements whose `source` follows (the first five, plus how many more),
  the bare diagram nodes that are re-keyed and `docs/<definition>.md` when it
  exists, and what does not follow (links, mentions in documentation text,
  tools that read the model, and the definition's default diagram
  `views/<definition>.hcl`, which keeps its file name).

## Renaming a system

The name field in the Inventory's detail header renames the open system with
one `rename_system` op (`path` is the bare system label, `newLabel` the new
one). Enter (or leaving the field) opens a confirmation dialog first; the
rename runs only on its Rename button (focused, so a second Enter confirms).
Escape, Cancel or a click outside writes nothing.

- The dialog lists what follows the rename: connection paths that start at
  the system (`/system/…`), the views bound to it, the number of placed
  components whose keys change, and `docs/<system>.md` when it exists. It
  also says what does not follow: links and bookmarks to the system's pages,
  mentions in documentation text, tools that read the model, and the name of
  the system's default diagram (`views/<system>.hcl` keeps its file name and
  label, so the Inventory no longer previews it for the renamed system).
- Inside the model only absolute paths name a system: every `from`/`to` and
  `realized_by` entry starting with `/old/` (in any scope) becomes `/new/`.
  The serializer writes endpoints absolute, so in practice every endpoint of
  the system follows. A same-named definition is left alone.
- Every component key under the system changes (`old/a` → `new/a`); the op
  reports them as `componentRenames`, plus one `systemRenames` entry. Every
  view file is rewritten in one pass: views bound to the system are re-bound
  (`rename_systems_in_views`) and their nodes re-keyed
  (`rename_components_in_views`).
- Refuses an empty name, a name with `/`, or one another system already uses
  (E000, shown under the field before the dialog opens); an unknown system,
  an unchanged name, or a path with `/` is an idle refusal.
- Model, view and docs rewrites are one undo step (Ctrl+Z on the page). The
  MCP `rename_system` tool runs the same op and rewrites every view file on
  disk.

## Renaming a port

A port's name field in the Node Inspector renames the port with one
`rename_port` op (`rhizome-core::mutation`), committed on Enter or when the
field loses focus. Escape puts the current name back.

- Ports live on component _definitions_, so the rename reaches every instance.
  The op rewrites every connection endpoint that lands on the port, in every
  scope: relative, absolute, nested (`outer/inner/port`) and `./port`
  delegation endpoints. Endpoints are found by resolving the model, so a port
  of the same name on another definition is left alone.
- Views key a port's `port` block (`side`, `offset`, `visible`) by its label.
  The op reports each placed instance whose port changed (`portRenames`). The
  open view's state is re-keyed in memory, and every other view file is
  rewritten with `rename_ports_in_views`, so the port keeps its spot and shown
  flag everywhere.
- The field refuses an empty name, a name with `/`, or one the component
  already uses. The error shows under the field and nothing is written.
- Model and view rewrites are one undo step.
- A full `ports` list update (`update_component`) still replaces the list. One
  that drops a port a connection ends on is refused with E000 naming the
  connection, instead of the resolver's bare "has no port" error.

The MCP `rename_port` tool runs the same op and re-keys every view file on
disk.

## Renaming a connection

The name at the top of the Connection Inspector is an input that renames the
connection (its HCL label) with one `rename_connection` op
(`rhizome-core::mutation`), committed on Enter or when the field loses focus.
Escape puts the current name back. It is disabled while the project is
read-only.

- The op is addressed like `update_connection` (`scopePath` + `label`). A
  connection declared in a definition is renamed there, so every copy of it in
  the instances follows. Delegation edges can be renamed too.
- Every `realized_by` entry that resolves to the connection is rewritten, from
  any scope. Entries are found by resolving the model, so an entry naming
  another connection with the same label is left alone.
- Views key a connection's `connection` block (`hidden`) by name within their
  system. The op reports the systems holding a copy (`connectionRenames`). The
  open view's state is re-keyed in memory, and every other view file over
  those systems is rewritten with `rename_connections_in_views`, so a hidden
  connection stays hidden everywhere.
- The field refuses an empty name, a name with `/`, or one any connection in
  the model already uses (the New-connection dialog's rule, since views key
  connections by name). The error shows under the field and nothing is
  written.
- The connection stays selected under its new name. Model and view rewrites
  are one undo step.

The MCP `rename_connection` tool runs the same op and re-keys every view file
on disk.

## Diagnostic locations

Each row of the diagnostics panel (the status bar's expanded list) shows where
the diagnostic points, between its code and its message: `main.hcl:14` or
`views/overview.hcl:8` (see "Location" in `SPEC/diagnostics.md`). A
diagnostic with a file but no line (a view file with no `view` block) shows
just the path; project-wide diagnostics name no file and show nothing.

- The label links to the Code page with `?file=…&line=…`. The page opens that
  file, puts the cursor on the line (at its first non-blank column), scrolls it
  near the top — clear of the panel, which floats over the bottom of the page —
  and focuses the editor. It then drops `line` from the URL, so following the
  same link again jumps again.
- The Code page editor shows line numbers, so the line a diagnostic names can
  be found by eye too.
- `DiagnosticJS` carries the location as `file` and `line` (both optional).
  The book embed's verdict panel shares the row but shows no location.

## Tag chips

Every tag list in the web app (the view filter's include tags, the Node and
Connection Inspectors' tags, a protocol's tags in the Inventory) is edited with
the same chip input (`TagInput.svelte`):

- Typing a tag and pressing Space, Comma or Enter (or leaving the field) adds
  it as a chip. Spaces and commas separate tags, so pasting `power, video` adds
  two chips; duplicates are ignored.
- Tags already used on the same kind of element in the model are listed in a
  dropdown under the field, filtered by what is typed. Clicking one, or
  highlighting it with the arrow keys and pressing Enter, adds it as a chip at
  once.
- A chip's ✕, or Backspace in the empty field, removes a tag.
- Each added or removed chip is written at once, as one undo step.

## View filters

With nothing selected, the Modeling page's left sidebar shows a **Filters**
section below the Diagrams tree. It edits the open view's
`filter.include_tags` (SPEC.md §2.10) as chips (see [Tag chips](#tag-chips)).

- Each change is one undo step and is saved with the view, like a drag.
- Under the chips, the section lists the tagged components the view does not
  show yet. This is the editor-side mirror of W023, computed on the unsaved
  canvas state (`viewFilter.ts`), so ticking a component clears it at once.

## Interfaces page

`/projects/<id>/interfaces` lists the outward-facing interfaces of one or more
components, one chapter each, in the shape of an interface control document
(ICD). Each chapter is a table under a sticky header (the component's icon in
its model colour, key, name and counts) that collapses; a component with
nothing to list starts collapsed. The page is read-only: it projects the
compiled model and writes nothing.

- **Rows.** The scope's ports with `external = true`, one row each. Ports that
  are not external are internal and never listed, and neither are the
  interfaces of the scope's children. Columns: port, protocol, role, the
  components wired to it, required/optional, tags and warnings.
- **Connected to.** The other end of every connection that touches the port
  from outside the scope. A delegation edge (the other end is inside the
  scope) is not a peer: the detail names the inner port the interface
  terminates at. A definition has no peers; its rows are a contract.
- **Warnings.** Derived from the same rules as the compiler for the rows
  shown: W010 for a required port nothing outside is wired to, W008 for a
  protocol that differs from the peer's. A port that names no protocol (and is
  not a proxy port, which inherits one) reads "Not specified" in its protocol
  cell and carries the page's own `no-protocol` notice, which has no
  compiler code and no spec link. `protocol:none` filters to those ports, and
  the counts say how many are unspecified.
- **Scope bar.** One query field. Its leading chips are the scope (any placed
  component or top-level definition, completed from the model; choosing one
  adds a chapter, a chip's `x` removes it, even the last one, which leaves a "No component selected" note); the chips
  after them are filter terms: `tag:`, `protocol:`, `role:`, `peer:` or free text.
  Terms on one field are alternatives, terms on different fields all hold.
  The filters apply to every chapter. Enter takes the highlighted completion
  (typed text is used as written only when nothing is offered for it), and
  Backspace in the empty field removes the newest chip. The filter expression
  is remembered in `localStorage` (`rhizome-interfaces-filters:v1`), so it
  survives page switches and reloads; filters in the address win and replace
  it.
- **Group by** none, protocol or peer. Grouping by peer lists an interface
  under each component it is wired to.
- **Details** open in place on a row: wiring, warnings and the messages and
  fields of the protocol (a placeholder when the protocol defines none).
- **Peers.** A peer that has a chapter of its own on the page links to it.
- **Address.** `?scope=<key>&scope=<key>&f=<term>&group=<protocol|peer>`
  carries the view, so it can be linked. Unknown scopes are dropped; with none
  left the page opens on the first placed component that has interfaces.

## Persistence

The editor keeps every project in a virtual filesystem (`web/src/vfs/`), which
has two interchangeable backends. The path-based facade (`vfs/fs.ts`, shaped
after `node:fs/promises`) is the only thing pages use; the id-based
`ProjectStore` beneath it is an implementation detail.

- **Browser** (default): one JSON document in `localStorage` under
  `rhizome:vfs:v1`.
- **`rhizome web`** (when the build sets `VITE_RHIZOME_SERVER_URL`): `GET
/api/vfs` fetches the whole VFS for bootstrapping, then each project is
  written on its own through `PUT /api/projects/{id}/files`
  (`{ user, base_version?, files: [{ path, content? }] }`, paths
  project-relative) and removed through `DELETE /api/projects/{id}`. Every
  write takes the project's lock first (free projects auto-acquire; held
  elsewhere the write is refused) — so one tab can no longer overwrite or
  delete another tab's projects. (`PUT /api/vfs` is gone and answers 410.)

Collaboration runs on those locks (proposal 0004, implemented): the open
project polls `GET .../state` every 4 seconds (backing off to 30 s while the
server is unreachable), the holder renews its 15 s lease with a heartbeat
every 10 seconds, and a minute without edits frees the project even while
heartbeats arrive. A page whose project is held by someone else goes
read-only — editors refuse input, creation buttons hide or disable, and a
refused write reloads and names the holder in a toast. A lock badge (🔒 +
holder, with a display-name rename) sits in the navbar and in the status bar.
A closing tab says goodbye with a best-effort `POST .../release`; the lease
lapsing covers the rest. On the Modeling canvas the freeze is total while
held elsewhere: node/annotation drags, resizes, port and connection
gestures, mutating shortcuts, and mutating context-menu rows never start
(the canvas shows `not-allowed`), while selection, panning, zooming, and
detail-view jumps stay live as read-only navigation. Followers also reload without writing: each page
tracks the polled version and, when it moves under someone else's hold,
silently re-reads (store cache invalidated first, pending debounced writes
cancelled rather than flushed so they cannot clobber the remote edit) —
skipped while a modal, canvas gesture, or auto-layout is in flight and
retried on the next poll; a version that disappears means the project was
deleted, which toasts and returns to the project list.

The server does not invent a container format for that payload: it expands a
project into a **directory of ordinary files** — `main.hcl`, `views/*.hcl`,
`docs/*.md`, plus anything else the project contains — one directory per
project, named by the project's address (`vfs/slug`). So a data dir is a plain
directory tree, the repository's `examples/` is a valid one, and the files a
project is made of are the files on disk. See `rhizome-server`'s `storage`
module for the exact layout and what it deliberately ignores (hidden entries,
symlinks, directories that are not projects).

> The sections above describe an earlier prototype of this app (a read-only
> viewer over hardcoded examples). The persistence layer described here is
> current.

## Build & Dev

```bash
cd web

# Install dependencies
npm ci

# Development server
npm run dev

# Production build (output: web/build/)
npm run build

# Preview production build
npm run preview
```

The WASM binary must exist before building
(`wasm-pack build crates/rhizome-wasm --target web --release`).

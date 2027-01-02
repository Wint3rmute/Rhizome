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
4. `rhizome-render` turns `Model` + `ViewDefinition` into a scene, with projected
   connections and ports per view-rendering.md §6.2–§6.8. The editor, embeds, the
   Overview gallery, Inventory's preview, the Flow player and the book's examples
   all draw that scene: rectangles for components, lines with arrowheads for
   connections.
5. Pan/zoom via mouse drag and scroll wheel.
6. Hover hit-testing shows component details (full_name, tags, ports) in an
   overlay panel.

SVG and PNG files come from [`rhizome render`](cli.md#render--diagrams-as-pictures).

## Touch input

The Modeling canvas and the embedded diagram view work with fingers
(`touchGestures.ts`); the browser does not scroll or zoom the page under them.

- Two fingers pan and pinch-zoom the diagram.
- One finger pans, also when it starts on a component, note or port that is not
  selected. A tap selects it (a tap on empty canvas clears the selection).
- A selected component or note drags with one finger, and its resize and
  connect handles work the same way. A wobble of a few pixels is still a tap.
- There is no touch marquee selection.

Diagram text cannot be selected, by finger or mouse.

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

## Dragging a connection

Dragging a connection's line slides the ports at both its ends along their
sides, so that they stay level with each other. A press that does not move is a
click. Snap-to-grid applies, and one undo takes the drag back.

| Ends                                     | What the drag does                                            |
| ---------------------------------------- | ------------------------------------------------------------- |
| Left or right sides, or top or bottom    | Both ports go to the pointer's height (or `x`)                |
| Such sides, boxes that don't overlap     | Each port stops at the end of its side nearest the other      |
| One vertical and one horizontal side     | Each port follows the pointer along its own side              |
| The same side of two separate boxes      | Both ports move by the same distance                          |
| A port that other connections use too    | It stays, and the other port lines up with it                 |
| Both ports used by other connections too | Both move                                                     |
| Ports the view had not placed            | Their neighbours are placed where they are, so none move over |

On touch, only the selected connection drags.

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

## Renames

Systems, component definitions, instances, ports, connections and protocols
are renamed with one `rename_*` op each (`rhizome-core::mutation`). Every rename follows
the same rules, from one engine (`mutation/rename.rs`):

- **One atomic op.** The declaration is relabeled and everything naming it is
  rewritten together; if the model would not resolve afterwards, nothing is
  written.
- **One name rule.** An empty name, a name with `/`, or one already taken in
  the entity's namespace is refused with E000 (the same message in every
  name field, from `web/src/modelNames.ts`, shown under the field before
  anything is written). An unknown target or an unchanged name is an idle
  refusal.
- **References are found by resolving the model**, not by matching text. A
  path segment (`from`, `to`, `realized_by`) is rewritten only when it
  resolved to the renamed declaration, in whatever spelling (relative,
  absolute, `./`, `..`, nested) and from whichever copy of a definition; only
  that segment changes. A same-named entity elsewhere is left alone.
- **Effects outside the model file** are reported as one list of
  `RenameEffect`s (`renames`), found by comparing the model before and after
  entity by entity: view bindings (`system`), node keys (`node`), `port` and
  `connection` blocks, labels in the view filter's `components` list
  (`filter_component`), and the doc file (`doc`). The open view's state is
  re-keyed in memory; every other view file is rewritten with
  `apply_renames_to_views`, and `<old>.md` anywhere under `docs/` moves to
  `<new>.md` next to it when the old label is gone and the new one names only
  the renamed entity (a doc already under the new name is never
  overwritten).
- **A view filter's `components` list follows component labels** in the
  view's system: a relabeled component's new label replaces the old one, or
  joins it when other components of that system still carry the old label,
  so the list matches the same components as before.
- **One undo step** covers the model, the view files and the doc. The MCP
  `rename_*` tools run the same op and follow the same effects on disk.

### Renaming an instance

The Node Inspector's _Instance Name_ field renames a placed instance
(`rename_instance`, `path` + `newLabel`), committed when the field loses
focus. The instance's `instance` block is renamed, so when it sits inside a
reusable definition every copy follows, in every system placing it, whether
it is addressed through a placement (`sys/outer/inner`) or its definition
(`outer/inner`). The key of the instance and of every component below it
changes. A bare label addresses a definition (use `rename_component`) and is
an idle refusal.

### Renaming a component definition

A top-level definition (bare label, e.g. `motor`) is renamed with
`rename_component`. Each `instance` block whose `source` names it (in any
system or definition) is re-pointed. Placed instance keys do not change; the
definition's own node and its children's keys do (`motor/…`). An instance
path is an idle refusal.

In the Inventory, the definition's name field asks for confirmation first,
with the same dialog as a system rename (see below): it lists the placements
whose `source` follows (the first five, plus how many more), the bare diagram
nodes that are re-keyed and `docs/<definition>.md` when it exists, and what
does not follow (links, mentions in documentation text, tools that read the
model, and the definition's default diagram `views/<definition>.hcl`, which
keeps its file name).

### Renaming a system

The name field in the Inventory's detail header renames the open system with
`rename_system`. Enter (or leaving the field) opens a confirmation dialog
first; the rename runs only on its Rename button (focused, so a second Enter
confirms). Escape, Cancel or a click outside writes nothing.

- The dialog lists what follows the rename: connection paths that start at
  the system (`/system/…`), the views bound to it, the number of placed
  components whose keys change, and `docs/<system>.md` when it exists. It
  also says what does not follow: links and bookmarks to the system's pages,
  mentions in documentation text, tools that read the model, and the name of
  the system's default diagram (`views/<system>.hcl` keeps its file name and
  label, so the Inventory no longer previews it for the renamed system).
- Inside the model only absolute paths name a system (`/old/…` becomes
  `/new/…`). The serializer writes endpoints absolute, so in practice every
  endpoint of the system follows. A same-named definition is left alone, and
  keeps the shared doc file.
- Views bound to the system are re-bound and every key under it changes.

### Renaming a port

A port's name field in the Node Inspector renames the port (`rename_port`,
`component` + `label` + `newLabel`), committed on Enter or when the field
loses focus. Escape puts the current name back.

- Ports live on component _definitions_ (an instance path addresses its
  definition), so the rename reaches every copy, and every connection
  endpoint landing on the port, including `./port` delegations.
- Views key a port's `port` block (`side`, `offset`, `visible`) by its label
  under its node, so the port keeps its spot and shown flag everywhere.
- A full `ports` list update (`update_component`) still replaces the list. One
  that drops a port a connection ends on is refused with E000 naming the
  connection, instead of the resolver's bare "has no port" error.

### Changing a connection endpoint

In Modeling and Connections, each endpoint's Port selector changes only that
end of the selected connection declaration. It keeps the component path and
leaves the old port intact. A different protocol is flagged but selectable,
so both ends can be changed in sequence. Creating and selecting a new port
is one undoable `update_connection` edit (`from_port` or `to_port`).
Edit port properties opens the definition editor. Its Port ID field renames
the port across all instances and connections.

### Renaming a connection

The name at the top of the Connection Inspector is an input that renames the
connection (`rename_connection`, addressed like `update_connection`:
`scopePath` + `label`), committed on Enter or when the field loses focus.
Escape puts the current name back. It is disabled while the project is
read-only.

- A connection declared in a definition is renamed there, so every copy of it
  follows. Delegation edges can be renamed too. Every `realized_by` entry
  that resolves to it is rewritten.
- Names are unique model-wide (the New-connection dialog's rule), since views
  key a `connection` block (`hidden`) by name within their system; views over
  each system holding a copy follow.
- The connection stays selected under its new name.

### Reversing a connection

A "Reverse direction" button under the From/To rows of the Connection
Inspector swaps the connection's `from` and `to` (`reverse_connection`,
addressed like `update_connection`: `scopePath` + `label`). It is one undo
step, every other attribute (name, `realized_by`, tags, …) is kept, and the
connection stays selected. It is disabled while the project is read-only.

- A connection declared in a definition is reversed there, so every copy of
  it follows.
- Where the port roles give a direction, the arrow on the canvas follows them
  (view-rendering.md §6.1) and stays as it is.
- The new direction is checked like any other edit: a blocking error
  refuses the reversal and writes nothing, and warnings (e.g. port roles)
  show as usual.

### Reading a realization

The "Realization" section of the Connection Inspector says whether the selected
connection is complete, names the connection that blocks it, and lists its
`realized_by`, one row per entry. A closed row shows whether that connection is
complete, its path in the system and the components at its two ends.

A row opens to show the rest: the full name, the protocol, the ports, the
connection's own `realized_by` and what it is missing when it is incomplete. One
row is open at a time. An open row can also select its connection on the canvas,
when the view draws it, and remove it from the list.

### Connection breakdown

**Connections** in the project navbar opens `/projects/<namespace>/<project>/connections`.
It goes straight to the first connection of the list. Only a project without
connections shows an empty page.
The resizable left pane lists the project's connections. Search by label, full
name, scope, endpoint path or protocol. Selecting a result keeps the search
and opens the breakdown in the center. The right Inspector edits a selected
hop independently of the root named in the URL. **Open as root** follows that
hop in its own scope. Both panes collapse and resize. When the diagram would
have less than 600 px beside two usable panes, the panes become drawers.
Tapping the current connection closes the browser drawer. On this page the Ctrl-K palette lists the same connections, with
no files, and finds one by its name, full name or protocol. Choosing one opens
its breakdown. In the breakdown, each hop is immediately followed by its visible descendants
in route order. Parallel alternatives retain their declaration order.

The inspector's **Breakdown** link and the connections on a protocol's Usage
tab open `/projects/<namespace>/<project>/connections/<name>/`. The page reads
the whole compiled project, including connections hidden in the current view.
A bare name selects a single placed connection or, if there are no placements,
a definition. When more than one matches, the user chooses the scope. Links
can address a specific copy or definition with `?scope=<scopePath>` and retain
the project's revision or baseline.

The breakdown is an interactive Rhizome diagram with the grid, component boxes,
port labels and connections of Modeling. [`rhizome-render`](architecture.md#rhizome-render)
lays it out, and [`rhizome render --connection`](cli.md#render--diagrams-as-pictures)
draws the same as a file. A column represents a place under the
compiler's containment rule, with the component's box at the top. A route can
revisit a place, which then gets another box, and can use a connection in
either direction. Each hop is a solid connection between two columns, with its
arrowhead at the declared destination. Dashed connectors lead down from a
connection to the hops in its `realized_by`.

The boxes name the ports that the selected hop's layer uses, at most one for
each side. The two boxes at the ends of the selected hop name only its own
ports. A port of a nested component is shown with its path, such as
`immich/http`. The selected hop is drawn heavier. Other uses of the same
connection take its colour only. A blocker has a warning icon and a
tinted name, and the connections above it that it leaves incomplete have a
dashed circle. The line below a name shows the protocol, unless its hops are
drawn underneath, and the warnings "Off route" and "Incompatible".

The component boxes are centred on the same point of the page for every
connection and number of layers, halfway across the diagram and near its upper
edge. The drawing grows with the page and scrolls once the names no longer fit.
Where it would be narrower than 600 px, the hops are a list instead, as on a
phone.

Opening another connection and changing **Visible layers** animate the diagram
like a switch between two views in Modeling, over the transition time from
Settings. Places, hops and connectors that both drawings have move to their new
position, and the others fade. The diagram zooms around the centre of the
component boxes. With reduced motion it changes at once.

Parallel hops occupy separate rows in the same layer. Shared connections are
counted once and can be selected in each parent. Their descendants expand at
the first occurrence, with a link to it from the other occurrences.
Recompiling the same connection preserves the open tab, layer limit, scroll
position and selected path, including which occurrence of a shared hop was selected.
If a hop disappears, selection moves to its nearest remaining ancestor. Another
connection starts with **Checks**, all of its layers and its own selection.

The page opens on the first blocking connection, with buttons for every
independent cause. Selecting a hop shows its ancestors, endpoint ports and
inherited values, carrier check, and realizing hops. **HCL** shows the actual
declarations with links into Code. **Checks** lists relevant compiler warnings
at the project's warning level. A route gap or incompatible carrier can appear
on a complete connection. Delegations and projects that fail to compile show
an explanation and a source link instead of a diagram.

The Inspector shares connection, port and realization editing with Modeling.
A change uses project history (Ctrl/Cmd+Z and redo), including any rename
across views and flows. The compiled model drives the diagram and checks.
Removing a realizing hop only removes the reference. Deleting a connection
requires confirmation. Read-only projects retain navigation.

For a continuous multi-hop realization the two inspectors show a vertical
timeline numbered from the inspected connection's source. Each row gives the
status and endpoints in traversal order, even when the declared arrow points
backwards. Parallel alternatives and gaps remain unnumbered. In Connections,
hover or focus previews the occurrence and activating it inspects the hop.
In Modeling the row expands to offer its details and canvas actions.

### Adding a realization

The "Add realization" picker in the Connection Inspector adds one connection to
the `realized_by` list of the selected one. It offers exactly the connections
that the compiler accepts there
(`rhizome_core::validate::realization_candidates`), each with the components at
its two ends, under these headings:

1. **Completes the route**: with it, the list links both ends of the selected
   connection. A connection on a lower layer between the same two components does
   so by itself, and the last missing hop does so together with the others.
2. **Continues the route**: it leads on from one end, or from the hops that
   already lead there, and needs more hops after it.
3. **Other connections**: it brings the two ends no closer.
4. **Cannot carry `<protocol>`**: its protocol does not list the protocol of the
   selected connection in `encapsulates`, so adding it raises `W021`.

A connection on a leaf protocol and a delegation edge take no `realized_by`
(`E019`). The inspector says so in place of the picker.

### Showing a realization on the canvas

While a connection is selected in Modeling, the connections that realize it
pulse in yellow. These are the ones in its `realized_by`, the
ones that realize those, and so on down, as far as the view draws them. When the
view hides a layer, the layers below it still pulse. The yellow takes a second
to fade in, which shows that it follows from the selection. With reduced motion
they turn yellow at once and don't pulse.

### Renaming a protocol

The name field at the top of the Inventory's protocol detail pane renames the
open protocol (`rename_protocol`, `path` + `newLabel`). Enter (or leaving the
field) opens the same confirmation dialog as a definition or system rename,
listing the ports that name the protocol (the first five, plus how many more)
and the protocols that carry it; the rename runs only on its Rename button.
Escape in the field puts the current name back.

- Every port `protocol` and every `encapsulates` entry naming the protocol
  follows. The resolver only warns about an unknown protocol (W014, W022),
  so these are the references a rename must not miss.
- Views and docs never name a protocol, so nothing outside the model file
  changes. The protocol stays open under its new name (the URL follows), and
  Ctrl+Z on the page undoes it like a definition or system rename.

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

## Diagram diagnostics

In Modeling and Inventory, a circular warning badge is centered on the upper
right corner of each component with warnings at the current warning level.
Badges move and fade with their components. The **Diagnostics** toolbar toggle
shows or hides all badges and remembers the choice across views, projects
and reloads in this browser.

Even with badges hidden, hovering over a component or a connection label
shows the relevant warnings in a comment-style popup. Only the label
triggers a connection popup. It opens beside the label on a vertical
segment and above or below the label on a horizontal segment.

Port warnings appear on the owning component and on connections using that
port. An unused port warning (W010) stays on the component because a proxy
port may still be wired internally. Diagnostic codes link to their reference pages. File and
line links stay in the diagnostics panel. Press Escape or use the close button
to dismiss the popup.

## Project scripts

The Code page runs the open script (see [scripts.md](scripts.md)) with **Run**
in its header, and shows what it came to
in a panel below the editor until that is closed. The panel stays when a problem's
location opens another file.

- `scripts/scriptWorker.ts` runs scripts in a Web Worker with its own instance of
  the WASM package. **Stop** ends the worker.
- Every script has a result, whatever it does to the engine (`runInWorker`). One
  that takes too long or overflows the browser's stack fails with an error, and
  the scripts after it run in a new worker. "No result" is only for a run that
  was stopped, and for an engine that did not load.
- `ProjectModel.validate` runs the project's validators once nothing has changed
  for 0.4 seconds, and stops them when something does. What they find joins
  `ProjectModel.diagnostics`, so it shows wherever compiler warnings do. Until a
  run ends, the warnings of the one before stay.
- Ctrl/⌘+Enter runs the open script, from the editor too, and starts it over if
  it is still running. In other files the key adds a line, as Monaco has it.
- The editor completes and checks scripts with Monaco's TypeScript worker, which
  loads with the first script someone opens. The script API's types come from
  the WASM package (`script_api_types`). The project's other files under
  `scripts/` are handed over too (`setScriptModules`), so it follows imports.
- A new file in `scripts/` starts as a small script that prints the model's
  parts, one in `scripts/validators/` as a small check.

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

Modeling keeps Diagrams, Components and Connections in the left Browser.
Choose a name to inspect it on the right. Checkboxes change visibility in
the diagram independently of selection. The Inspector opens **View** by
default and switches to **Selection** when an object is selected. Switching
back to **View** keeps the selection. Its **Filters** section edits the open view's
`filter.include_tags` (SPEC.md §2.10) as chips (see [Tag chips](#tag-chips)).

- Each change is one undo step and is saved with the view, like a drag.
- Under the chips, the section lists the tagged components the view does not
  show yet. This is the editor-side mirror of W023, computed on the unsaved
  canvas state (`viewFilter.ts`), so ticking a component clears it at once.

## Interfaces page

`/projects/<namespace>/<slug>/interfaces` lists the outward-facing interfaces of one or more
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

A project's id is its address, `<namespace>/<slug>` (`vfs/projectId`), and
every project page lives under `/projects/<namespace>/<slug>/…`. In database
mode a project is created in its creator's namespace, their account's username
(`/projects/ada/drone/modeling`), or in a group they own when picked in the
new-project dialog; browser-only and folder mode keep every project in `local`
(`/projects/local/drone/modeling`). Ids saved before namespaces existed are
read as `local/<slug>`.

Whether there is a server is fixed when the app is built, by
`VITE_RHIZOME_BACKEND` (`web/src/backend.ts`). A `none` build (Storybook, the
Vite dev server on its own) is browser-only and never asks for one. A `server`
build, the one `rhizome web` serves, asks `GET /api/instance` at start-up which
mode the server runs in. While the server does not answer (within 10 seconds),
the app shows only that it can't reach it, and keeps trying; it never falls
back to browser-only mode. A project request is given up after 30 seconds, and
edits that could not be saved are sent again on their own, after 2 seconds and
then ever later (up to 30), and as soon as the live connection is back. Meanwhile
the browser asks before closing or reloading a page whose edits the server has
not taken (`wouldLoseEdits` in `web/src/netActivity.ts`).

- **Browser-only**: one JSON document in `localStorage` under
  `rhizome:vfs:v1`.
- **Server** (`rhizome web`, database mode, or `rhizome web --folder <dir>`):
  nothing is loaded up front. `GET /api/projects` lists the projects, and a
  project's files are fetched when it is opened
  (`GET /api/projects/{namespace}/{slug}/files`). Each change saves that one
  project through `PATCH .../files` with only the files that changed
  (`{ base_revision?, changes: { path: content | null } }`), or through
  `PUT .../files` (`{ base_revision?, files: [{ path, content? }] }`, paths
  project-relative) when a directory was added or removed, most files
  changed, or the server holds nothing yet. When another tab's save names
  its files (`saved {previous, paths}`) and this tab is at `previous`, the
  reload fetches only those (`GET .../files?path=`); otherwise the whole
  tree.
  A rename is one `PATCH` of the project (`{ name }`), which moves it to the
  new slug, and `DELETE` removes it: to the trash in database mode, where the
  projects page lists it (`vfs/trash.ts`, `TrashPanel`) with Restore and
  Delete for good, and for good in folder mode. A trashed project keeps its
  address, so creating or renaming onto it is refused. Every write takes the project's lock first
  (free projects auto-acquire; held elsewhere the write is refused), so one
  tab cannot overwrite or delete another tab's projects. A project created in
  the page reaches the server with its first save. The server's API is in
  [cli.md](cli.md).

Collaboration runs on those locks (proposal 0004, implemented). A lock
belongs to the browser session plus the tab (`x-rhizome-tab`, kept in
`sessionStorage`, so a reload keeps it), and other people see the display
name the tab sends (`x-rhizome-name`). Each tab keeps one WebSocket
(`GET /api/live`, `collab/projectLock.svelte.ts`) subscribed to the open
project, so saves, the lock changing hands, moves and deletions show up at
once. The navbar shows who else has the project open
(`PresenceAvatars.svelte`): overlapping initials, one per person and never
yourself, three at most and then "+N", a ring on the lock holder, dimmed
while all their tabs are in the background; each tooltip names what they
have open (`Modeling › drone.hcl`), and a click lists everyone, guests
marked. A dropped socket reconnects with backoff (1 s doubling to 30 s, with
jitter) and the state it gets on resubscribing catches the tab up; a tab
hidden for 5 minutes closes it until it is shown again. The status bar's
network cell shows "Reconnecting…" or "Disconnected" while the socket is
down (connected and idle it reads "Project Saved", and "Not saved" while the
server has not taken the last edits), and opens a details
popover: the state and since when, the projects followed, the last update,
the reconnect attempt and next try, a "Reconnect now" button, the requests in
flight and the last failed one (`NetStatus.svelte`, `liveStatus.ts`). Each save is checked
against the version the page read or last saved (`base_revision`), so a
save over a change the page has not reloaded yet is refused. That includes
the last save of a closing page, which names the version it knows and says
that an earlier save of its own may be in flight, and a save after a rename,
which keeps the version. Edits whose save got no answer are merged with the
server's files only while that is still the same project; when it is gone, or
another one took its address, a toast offers to save them as a new project.
While the
holder's socket is open the server renews its 15 s lease (the tab sends no
heartbeats); a socket that drops and reconnects within the lease keeps the
lock, and a minute without edits frees the project anyway. A page whose project is held by someone else goes
read-only — editors refuse input, creation buttons hide or disable, and a
refused write reloads and names the holder in a toast. A lock badge (🔒 +
holder, with a display-name rename) sits in the navbar and in the status bar.
When someone else (a person, another tab or an MCP client) takes the lock of
the open project, a toast names them. A holder who takes it again within five
minutes of letting go is not announced again, since an MCP client's lock lapses
between its edits.
A closing tab's socket closes with it, and its lease lapses within 15 s; the
Unlock button frees the project at once with `POST .../release`. On the Modeling canvas the freeze is total while
held elsewhere: node/annotation drags, resizes, port and connection
gestures, mutating shortcuts, and mutating context-menu rows never start
(the canvas shows `not-allowed`), while selection, panning, zooming, and
detail-view jumps stay live as read-only navigation. Followers also reload without writing: the shared
project model tracks the changes this tab did not make and, when there is one
(also while this tab holds the lock: another program may have changed the
folder), silently reads the project again, whichever page is open. Pending
debounced writes are cancelled rather than flushed so they cannot clobber the
remote edit, and editors are read-only until the read succeeds (it is retried).
It waits while a modal, canvas gesture, or auto-layout is in flight. A page never reloads its own saves. A project deleted
elsewhere, or taken away from the viewer, toasts and returns to the project
list.

Every request that changes something also sends `x-rhizome-csrf`, which the
server requires (`collab/identity.ts`).

**Application navigation.** The navbar brand always links to the home page
(`/`). Home offers a shortcut to the most recently updated project. All
projects opens `/projects`, while Your projects opens the signed-in user's
namespace. The sidebar groups workspace, settings and administrator links,
highlights the current destination and can be toggled from the navbar.
On desktop it starts open outside projects and closes on entering a project.
Switching project tabs preserves the toggle. Below 64rem it opens over the
page and closes on navigation, Escape or a click on the backdrop.
Project navigation stays in the navbar. Account and administration pages share a
section label, title and content width.

**Accounts** (database mode, proposal 0007; `account/`). When
`/api/instance` lists the `accounts` feature, the app reads `GET /api/me` at
start-up and keeps the account in shared state
(`account/accountState.svelte.ts`); it reads it again after the first save,
since a visitor's first change makes their guest account. Creating a project
makes sure there is an account first (`PATCH /api/me` with `{}`) and creates
the project in its username's namespace, or in a group the account owns when
the new-project dialog's namespace picker chooses one. The lock badge shows the
account's display name, and renaming there renames the account. The navbar's account
menu shows the name, `@username` and badges (`admin`, `guest`, `deactivated`,
`AccountName`), with links to the access tokens page, and Sign out for
accounts that are not guests. The sidebar's Administration section links admins
to Users, Audit trail and Instance settings. The account pages:

- `/settings` (Application settings) opens from the sidebar in every
  mode and from the account menu in database mode. It contains the theme, compiler
  error level, transition durations, thread icon size and guided tour.
  Thread icon size sets the pin diameter in diagram units (16–72, default 20)
  in Modeling. It is saved locally in `RHIZOME_THREAD_ICON_SIZE`.
- `/settings/tokens`: create an access token (name, read or read and write,
  expiry), shown once with a Copy button; list the tokens with their last use
  and expiry; revoke one.
- `/admin/users`: every account with its badges; deactivate (after a
  confirmation) or reactivate any but your own.
- `/admin/events` (Audit trail): everything
  recorded on the instance, newest first, with when, who, what, where (the
  project or group) and through what (web, MCP with its client and token,
  the command line), filtered to one kind (sign-ins, projects, members,
  groups, accounts, tokens), with Show older (`account/activity.ts`).
- `/admin/settings` (Instance settings):
  the switch that turns embed links off for the instance
  (`InstanceSettingsPage.svelte`).
- `/setup#<token>`: the first admin's username and display name, from the
  one-time link the server prints to its log.
- `/sign-in#<token>`: signs the browser in with a one-time link from
  `rhizome users sign-in-link`.

**Sharing** (database mode, proposal 0007; `account/sharing.ts`). Every
project entry carries the caller's `role` and the project's `visibility`.
The projects list splits into Your projects (your username's namespace), Your
groups' projects and Other projects you can see, each row named
`<namespace> / <name>` with the namespace linking to its page, a Private or
Internal badge, and View only for a Viewer. Project rows open the project.
The Overview footer offers Rename project and Delete project to owners
(`canManage`) on the current revision. Instance admins are Owners everywhere,
so they see these controls on every project. The account menu links to your
namespace, Groups, Application settings and Access tokens. The UI calls a handle a username for users and groups alike.
The dialogs that create a project (new, from an example, import, saving
rejected edits) ask for its visibility with the settings page's radios
(`VisibilityPicker.svelte`), Internal unless changed.
The sharing pages:

- `/projects/<username>`: a user's or group's projects that you can see; a
  group's page links to its members.
- `/projects/<namespace>/<slug>/settings` (Project settings, linked from
  the project navbar and Overview) controls who may see the
  project (private, internal, public), the users
  and groups it grants a role to (add by username with suggestions, change a
  role, remove), and moving it to your namespace or a group you own. Anyone
  but an owner sees the visibility, disabled, and why.
- `/groups`: your groups, and for admins a form that creates one (only
  admins create groups).
- `/groups/<username>`: the group's name and username (owners rename both), the
  default role its members get on its projects, and its members (owners
  add, promote and remove them; anyone may leave).

**Activity** (database mode, proposal 0007). A project's Overview shows its
activity feed (`ActivityFeed.svelte`): saves by one person under one lock
hold read as one editing session ("Ada Lovelace edited the project: 3
components added, 1 port renamed", with the model changes the server worked
out from the saves, so agents' edits are summarised too, and the undo labels
of what they did where there are no model changes), agents
with their client and an `agent` badge, and the renames, moves, visibility
changes and (for owners) membership changes between them; Show older reads
further back. Every save tells the server what it did (`vfs/saveHints.ts`):
the undo label of the transaction it belongs to (`TransactionManager`
labels undo and redo too), the core's logged actions and rename effects
(`applyModelMutation`) and files moved (`ProjectFs.rename`), sent as the
save's `hints`.

**History** (database mode, proposal 0007). `/projects/<ns>/<slug>/history`
(`HistoryPage.svelte`, linked from Overview) lists every revision, newest
first, grouped into editing sessions (consecutive saves under one lock
hold), with what each save did and the files it touched, the model changes
it made (a summary line that opens into the list of systems, components,
ports, connections and protocols added, removed, changed or renamed, from
the revision's `modelDiff`) next to that file list, and the project's
baselines, which also mark the revision they pin. Every revision offers
View, Compare with latest and Compare with each baseline; Editors restore
revisions and create baselines, Owners delete baselines.

Every project page opens read-only at a past state with `?revision=<n>` or
`?baseline=<slug>` (`history/history.ts`'s pins): the project layout pins
the store's reads to that state (`ProjectStore.pin`, which also refuses
writes), mounts the pages afresh, and shows `PastStateBanner.svelte` naming
the state, with Back to latest and, for Editors, Restore. The pin is shared
state (`history/pin.svelte.ts`): the lock turns every editor read-only while
it is set, and the navbar keeps it on its links. Code compares with
`?compareRevision=<n>` or `?compareBaseline=<slug>`: a bar names the state on
the left and the files that differ, and the editor becomes Monaco's diff
editor (`MonacoDiffEditor.svelte`, themed like the code editor through
`components/monacoTheme.ts`) against the page's own state on the right.

**Threads** (database mode, proposal 0007). A Threads toggle in the
diagram toolbar of Modeling shows the open view's threads as
pins (`ThreadPinsLayer.svelte`, drawn over the canvas: on a node's spot, on
a connection's label, or at the last known position when outdated). Pins are visible
by default. In Modeling only, the Ctrl-K action Toggle threads sidebar opens
or closes the discussion list independently of pin visibility. Right-clicking a node, connection or empty spot and choosing New comment
(or pressing C) puts a pin at that position at once, showing the pins if they
are hidden, and opens its popup with only the focused comment box. The first
comment creates the thread on the server, and the same popup goes on as its
discussion. Until then the pin is only in this browser: closing the popup
removes it when nothing is written and keeps it with its text otherwise,
Discard throws it away, and New comment elsewhere moves it. Open in sidebar
opens the side panel (`components/threads/ThreadsPanel.svelte`). It lists open
threads by default. The Show resolved checkbox stays in the footer and adds
resolved threads to the list and the canvas when pins are enabled. Selecting a thread opens its replies in
`ThreadView.svelte`, where you can edit your comments (owners and admins can also delete
any comment), resolve or reopen the thread, or use As it was then to see the starting revision. Comments are Markdown
(`CommentBody.svelte`, sanitized) written in `CommentComposer.svelte`, a
`MarkdownEditor` (see **Markdown editor** below) that completes `@mentions`
from the server's handles. An unsent reply is kept per thread while the project
is open, shared by the pin and the sidebar; replies go out one at a time, and one
that fails comes back to the box with the reason. The threads are shared state
(`threads/projectThreads.svelte.ts`), reloaded when the live socket's
`threads` cursor moves; `?thread=<id>` on Modeling opens a thread on its view.
`/projects/<ns>/<slug>/threads` (`ProjectThreadsPage.svelte`, linked from
Overview) lists every thread by view. The navbar's bell (`InboxBell.svelte`)
counts unread mentions, replies and new roles, and leads to the thread or
project. It keeps the live socket open, also outside a project, and reads the
inbox again whenever the socket reports a different unread count; it does
not poll. A read of the inbox or of a project's threads that fails is tried
again a few times, waiting longer each time. The Overview's activity feed reloads when the `activity` cursor
moves. Pins do not show in embeds.
Resolved pins are hidden by default and have a dashed outline when shown.
Direct links still open discussions when their resolved pins are hidden.
Circular pins, initials and count badges use the same SVG camera as the model.
They pan and zoom with components. Only the original author can drag a pin.
Dropping it inside a component anchors it to that relative spot on the
innermost component. Elsewhere it stays at the dropped diagram coordinates,
including when dropped near a connection. Escape cancels the drag. The discussion popover stays at screen scale.
Open pins use the default component outline color for the ring, initials and
count badge. The count excludes deleted comments. Clicking it expands a discussion at the pin
without changing the sidebar selection. Commenters can resolve or reopen the
thread directly from the pin. Open in sidebar leads to the full
thread for replies, editing and management.

**Markdown editor** (`components/editor/MarkdownEditor.svelte`). The app has one
text box for Markdown: comments (the sidebar and the pin popup, also for a new
thread), Flow step descriptions, component docs in Inventory and canvas notes
all use it. It has two modes, rich text (Tiptap, the default) and the Markdown
source, with a switch under the box. The choice is kept in `localStorage`
(`RHIZOME_EDITOR_MODE`). The value is Markdown in both modes:

- Text enters the rich mode through the app's own renderer
  (`renderMarkdown`) and leaves it through `prosemirror-markdown`
  (`richMarkdown.ts`). The value changes only when someone edits it, and an
  edit rewrites only its own top-level block (paragraph, list, …): the others
  keep their exact source, and lines wrapped in the source stay wrapped.
- A text the rich mode would damage (tables, images, task lists, reference
  links, footnotes) opens as Markdown, with a note saying so.
- The rich mode is a separate chunk loaded when the first box appears. Until
  then, or if it cannot load, the box is a plain Markdown one.
- Name completion (`completion.ts`) is one interface for both modes: it reads
  the text before the caret and replaces the end of it with plain text.
- The box grows with its text up to a limit; for docs it fills the pane
  instead. Dragging its corner sets its height, in both modes at once.

**Embed links** (database mode, proposal 0007). The Embed dialog of
Modeling shows Editors the open view's embed links
(`components/embeds/EmbedLinksPanel.svelte` over `embeds/embeds.ts`): make
one showing the latest state or a baseline, with an optional expiry; its
link (`…/embed/<view>#share=rhz_share_…`) and `<iframe>` code are shown
once; the list shows each link's creator, last use and expiry, and Revoke
stops it. While an admin turned embed links off the dialog says so. An embed
page whose fragment carries a token reads only what the link shows: the
project store becomes `vfs/embedStore.ts`'s read-only `EmbedProjectStore`,
filled from `GET /api/embed` with the token as a bearer token (no cookie, so
third-party cookie blocking does not matter), the page shows the link's view
whatever the URL names, and no lock is polled. A link that does not work
shows "This embed link does not work" instead of the diagram.

A Viewer's editors stay read-only even while nobody holds the lock: the lock
poll reads the caller's `role` from the state route, and the lock badge
shows an eye and "View only". When a project is renamed or moved, its old
address redirects: the lock poll notices the new `id` while the project is
open, and opening an old link asks the server where the project went. Both
go to the same page at the new address (`vfs/projectId.ts`'s `movedPath`).
A save never follows a redirect: the store reads the version without
following it, so a write cannot land on a project that moved away.

The server does not invent a container format for that payload: it expands a
project into a **directory of ordinary files** — `main.hcl`, `views/*.hcl`,
`docs/*.md`, plus anything else the project contains — one directory per
project, named by the project's slug (`vfs/slug`). So a folder is a plain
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

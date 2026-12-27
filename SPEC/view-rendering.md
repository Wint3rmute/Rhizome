# View Rendering

How a view's `node` blocks and the system's connections turn into the edges
and ports a diagram draws. The compiler only parses and validates views (see
[SPEC.md §2.10](../SPEC.md#210-view-block)).
[`rhizome-render`](architecture.md#rhizome-render) applies these rules, for
`rhizome render` and for the web application.
Section numbers keep their historical `6.x` numbering so references stay stable.

> **Impl:** the `ViewDefinition`, `ViewFilterDefinition`, and `NodeLayout`
> structs are defined in [view models](models.md#view-models). Views are
> parsed from `views/*.hcl` and validated against the resolved `Model`
> (E016/E006/W016).

Views operate on the resolved system graph. They never modify the system
model: a view selects which components are visible (via `node` blocks) and
derives how system connections appear between those visible components,
including via projection (§6.2–§6.8).

### 6.1 Connection direction

Connection direction is inferred from the `role` values of the connected ports.
For projected connections the roles of the original ports apply unchanged.
For delegation, §6.1 reads *through* the chain via inherited roles: both ends
share one role, so the pair rule below cannot apply. Instead the inner port's
role orients the segment — `provider` inner supplies outward (inner → outer),
`consumer` inner sinks inward (outer → inner), `peer` is bidirectional. An
untyped inner stays arrowless. The external assembly edge keeps its own
inferred arrow, so an open box shows a continuous flow.

| `from` role         | `to` role                | Inferred direction             |
| ------------------- | ------------------------ | ------------------------------ |
| `provider`          | `consumer`               | unidirectional (`from` → `to`) |
| `consumer`          | `provider`               | unidirectional (`to` → `from`) |
| `peer`              | `peer`                   | bidirectional                  |
| `provider`          | `provider`               | ambiguous → W009               |
| `consumer`          | `consumer`               | ambiguous → W009               |
| `peer`              | `provider` or `consumer` | ambiguous → W009               |

Where the roles give no direction, because one is missing or they are
ambiguous, the arrow points from `from` to `to`.

### 6.2 Projected connections

Showing a low-level connection in a high-level view must not require
artificial connections or port hierarchies at intermediate component levels.
Instead, a view may display a connection between components that are visible
in that view even when the actual connection exists between their descendants.

A **projected connection** is the visual representation of an existing system
connection whose endpoints are mapped to visible ancestor components in a
view. Projection creates no new connection in the system model; it changes
only how an existing connection is represented in a particular view. The
projected connection retains the original connection's name and identity.

Example hierarchy:

```text
A
└── B
    └── port "input"

C
└── D
    └── port "output"
```

The actual system connection is `B/input ───────── D/output`. When a view
places only `A` and `C`, the renderer automatically projects the connection:

```text
A ───────── C
```

No intermediate connections, no forwarding ports, and no changes to the
system hierarchy are required. The edge is still the original connection,
shown at a higher visual level.

### 6.3 Endpoint resolution

For each system connection considered for rendering in a view:

1. Resolve the connection's actual source and destination ports and their
   owning components from the resolved system graph.
2. For each endpoint, find the **nearest visible ancestor**: starting from the
   owning component and walking up through component parent links (inclusive),
   the first component placed as a `node` in the view. If the owning component
   itself is placed, no projection is needed for that endpoint.
3. Represent the endpoint using that visible component and a projected port
   (see §6.4). A directly visible endpoint uses its original port; a projected
   endpoint uses the derived projected port.
4. Render the original connection between the resulting endpoints.

Visibility means placement as a `node` in the same view and system. The
projection is derived from the existing component hierarchy and view
visibility. It never requires explicit intermediate connections or manually
declared forwarding ports.

If either endpoint has no suitable visible ancestor, the connection is
**omitted** from that view by default. A connection is also omitted when
projection would render it as a self-edge: both endpoints resolve to the same
visible component but at least one endpoint was projected (see §6.7, item 2).
Direct self-connections — both endpoints directly on the placed component with
no projection — still render normally. There is no contextual-node fallback:
the existing view model draws a connection only when both ends resolve to
placed components, and projection generalizes that rule without adding a new
mechanism. The `hidden` flag on the view's `connection` block still applies
per original connection name, whether the rendering is direct or projected.
Mixed cases are allowed: one endpoint may be direct while the other is
projected — except that projection never renders an edge between an ancestor
and its own descendant (see §6.7, item 2). A connection whose resolved
endpoints are in an ancestor–descendant relationship with at least one
endpoint projected is omitted: it would read as the ancestor reaching into
itself, which obscures rather than clarifies. Direct system connections
between a placed ancestor and a placed descendant still render normally.

### 6.4 Projected ports

When a connection endpoint is projected onto a visible ancestor, the view
represents the underlying descendant port as a **projected port** on that
ancestor.

Projected port names are derived from the relative component path between the
visible ancestor and the component that owns the original port:

```text
<relative-component-path>/<original-port-name>
```

Examples:

```text
A
└── B
    └── port "input"
```

When `A` is visible and `B` is hidden, the projected port on `A` is named
`B/input`.

```text
A
└── B
    └── C
        └── port "input"
```

The projected port name is `B/C/input`.

The complete relative path is always used, so multiple descendants exposing
ports with identical names remain distinguishable (for example `B1/data` vs
`B2/data` on the same ancestor). Names are always derived relative to the
visible ancestor that actually renders the endpoint; if the view later places
an intermediate component, resolution re-derives a shorter name via the
nearest-visible-ancestor rule (§6.3).

Projected ports inherit protocol and role from the original port for rendering
purposes only: direction inference (§6.1) and displayed compatibility read the
originals. They do not inherit `external` / `required` and carry no validation
obligations whatsoever — a projected port neither satisfies an unconnected-port
(W010) obligation at the visible ancestor nor creates one. All validation reads
the original ports in the system graph (see §4). Projected connections are a
visualisation improvement only; they provide no means of checking the soundness
or completeness of the system.

Projected ports are not actual ports in the system model:

- They cannot be used as connection endpoints in system definitions
  (`connection.from` / `connection.to`) and do not participate independently
  in system validation (see §4).
- They add no score entities (see §5).
- They exist only as view-level representations of descendant ports.

### 6.5 View-level customization

Although projected ports exist only as view-level representations, they are
customizable in the view definition. At minimum, their visual position is
adjustable, exactly like other view elements:

- Visual customization belongs to the view, not the system model.
- Position and layout can be customized independently for each view.
- Customization does not modify the original port or its technical properties.
- Projected port identity and naming remain derived from the original port.
- The view can customize presentation without changing system connectivity.

Customization reuses the existing view HCL conventions — no separate
mechanism. Inside the visible ancestor's `node` block, a nested `port` block
named with the projected port name pins that dot (see §2.10):

```hcl
view "overview" {
  system = "sys"

  node "sys/A" {
    x = 20
    y = 50

    port "B/input" {
      side   = "right"
      offset = 0.25
    }
  }

  node "sys/C" {
    x = 200
    y = 50

    port "D/output" {
      side   = "left"
      offset = 0.5
    }
  }
}
```

The same `side`/`offset` semantics apply as for direct ports; ports without a
block fall back to the role default. Connection-level `connection` blocks
(`hidden`) apply to the projected rendering under the
original connection name, exactly as for direct renderings.

If the underlying hierarchy changes so a previously customized projected port
can no longer be resolved (renamed or removed descendant component or port,
or the ancestor is no longer the nearest visible ancestor), that `port` block
is ignored for rendering, like a stale `node` path (W016). It is non-blocking,
emits no system-model diagnostic beyond the existing view-path conventions,
and never alters system connectivity. The renderer falls back to the role
default when the customization cannot be applied.

### 6.6 Connection identity and semantics

A projected connection retains the original connection's name and identity.
Projection must not:

- Create a new system connection.
- Modify the original connection's endpoints.
- Change protocol compatibility.
- Alter connection direction or semantics.
- Participate in `realized_by` resolution.
- Affect system completeness scoring.
- Require additional ports or connections at intermediate hierarchy levels.

The projected connection is purely a view-level representation of the
original. Validation (§4), scoring (§5), `realized_by` semantics (§3), and
direction inference (§6.1) all operate on the system-model connection and its
original ports.

### 6.7 Edge cases

1. **Multiple connections between the same visible components:** preserve
   individual connections by default. Each retains its name, endpoints
   (projected as needed), and independent `connection`-block customization.
   The renderer must not silently merge them, even when their projected routes
   overlap.
2. **Both endpoints resolve to the same visible component via projection:**
   omit the connection. Projected self-edges are not rendered: when at least
   one endpoint was projected and both resolve to the same ancestor, the view
   draws nothing for that connection. This avoids ambiguous duplicate-name
   loops (e.g. `f1/inner` and `f2/inner` cloning the same definition under one
   placed ancestor `A`) and keeps projection sound — place the descendants to
   see internal connections. Direct self-connections declared in the system
   model still render and are subject to W005 as before.
3. **A resolved endpoint inside the other resolved endpoint via projection:**
   omit the connection. When at least one endpoint was projected and one
   resolved component is an ancestor of the other, the view draws nothing —
   an ancestor reaching into its own descendant (e.g. placed `A` and `B`
   with `B`'s peer hidden inside `A`) reads as the component connecting to
   itself and obscures the hierarchy. Place the hidden peer to see the real
   edge. Direct system connections between a placed ancestor and a placed
   descendant still render normally.
3. **Multiple descendant ports with identical names:** relative component paths
   distinguish projected ports (for example `B1/data` vs `B2/data`). The full
   relative path is mandatory, never just the leaf port name.
4. **Explicit high-level and low-level connections projecting onto the same
   visible endpoints:** render both. For example, a declared `A/p1 ─── C/p1`
   and a low-level `B/input ─── D/output` projecting to `A ─── C` appear as
   two edges. The renderer must not silently discard either; each keeps its
   own name and independent visibility/routing. This preserves architectural
   information across abstraction levels.
5. **Nested component paths:** always derive projected port names relative to
   the visible ancestor that renders the endpoint (§6.4). The nearest-visible-
   ancestor rule guarantees the shortest correct relative path for the current
   view.
6. **Stale port customization:** when the hierarchy changes and a customized
   projected port no longer resolves, ignore that `port` block for rendering
   (see §6.5). The view remains compilable; only presentation falls back. The
   underlying system change itself is validated normally.

### 6.8 Architectural principle

| Concept               | Responsibility                                                    |
| --------------------- | ----------------------------------------------------------------- |
| System connection     | Defines actual connectivity                                       |
| System port           | Defines an actual component interface                             |
| Proxy port            | Boundary alias for a descendant port (inferred type)              |
| Delegation connection | Forwards a boundary dot to its inner port (one segment per hop)   |
| `realized_by`         | Defines implementation relationships between abstraction levels   |
| Projected connection  | Represents an existing connection at a higher visual level        |
| Projected port        | Represents an existing descendant port on a visible ancestor      |
| View customization    | Controls visual placement and presentation                        |

The system model remains the source of truth for architecture and
connectivity. Views operate on the resolved system graph and derive projected
connections and ports from it. `realized_by` is unchanged: it relates system
connections across abstraction levels, while projection relates a single
system connection to its visual representation in a particular view.

### 6.9 Delegation rendering

Delegation reuses existing blocks — no view format change.

- **Closed box** (only the owner placed): the system-level assembly edge renders
  normally against the boundary dot. Delegation edges inside are not drawn —
  they belong to the unplaced interior.
- **Open box** (owner + children placed): the assembly edge arrives at the
  boundary dot on its outer face; each delegation edge draws one internal segment
  from the boundary dot to the child dot, arrowed by flow direction (§6.1:
  provider inner points outward, consumer inner points inward, peer draws both
  heads, untyped draws none). No transitive collapsing: two hops draw
  two segments. If the proxy dot is on side `S`, external uses `S` outward and
  delegation exits `opposite(S)` inward.
- **Half-open** (owner + some interior placed): segments to unplaced children are
  omitted like any undrawable edge under the existing draw-only-when-placed rule.
  The proxy dot then connects only to the external component, if visible.
- `node { port { side offset } }` pins the boundary dot as today. `hidden` on the
  system connection applies to its assembly rendering only; delegation segments
  follow the interior visibility of their owner.

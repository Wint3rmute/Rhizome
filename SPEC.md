# `rhizome` Specification

Rhizome is a code-first system architecture modeling tool. It combines:

- Architecture modeling
- Model-based Systems Engineering (MBSE)
- Code-first approach
- Gradual compilation (or rather validation) of your model

The goal of Rhizome is to make Software Architecture something more than drawing
diagrams and writing lengthy design documents. It provides a formalized modeling
language for defining system architectures at various levels of abstraction.

## 1. Project Structure

A project is a directory whose root holds the system model, `main.hcl`; view
definitions live under `views/*.hcl` and component documentation under
`docs/*.md` (one Markdown file per component, e.g. `component "plane"` ->
`docs/plane.md`).

```
project/
├── main.hcl        # system model (project marker)
├── docs/*.md       # component documentation
├── scripts/        # checks and generators in JavaScript
└── views/*.hcl     # system views
```

Scripts are not part of the model. People run those in `scripts/` from the web
app; those in `scripts/validators/` run whenever the project compiles, and what
they find are warnings (see `SPEC/scripts.md`).

All system model entities (`project`, `system`, `component`, `protocol`, `port`,
`connection`, `message`, `field`) live in the single system model file, so the
complete model round-trips to HCL without cross-file resolution.

### 1.1 Project Discovery

A directory is a project if and only if it directly contains `main.hcl` (the
**project marker**). Subdirectories and parent directories are never searched
and no other file name (including `system.hcl`) is accepted. Only `main.hcl`,
`.hcl` files under `views/` and `.md` files under `docs/` belong to the
project; any other file under the root, nested `main.hcl` included, is
ignored.

---

## 2. HCL Schema

> **Impl:** see [SPEC/models.md](SPEC/models.md) — raw deserialization structs,
> HCL parsing strategy, and resolved model types.

### 2.1 `project` Block (Optional)

```hcl
project {
  name        = "military-drone"
  full_name   = "Military Reconnaissance Drone"
  description = "Airframe, avionics and ground station of a recon drone"
  version     = "0.1.0"
  authors     = ["Alice", "Bob"]
}
```

| Attribute     | Type         | Required | Default        | Description                                  |
| ------------- | ------------ | -------- | -------------- | -------------------------------------------- |
| `name`        | string       | no       | directory name | Short project name                           |
| `full_name`   | string       | no       | —              | Display title of the project                 |
| `description` | string       | no       | —              | One-sentence summary of what the model shows |
| `version`     | string       | no       | `"0.0.0"`      | Semantic version                             |
| `authors`     | list(string) | no       | `[]`           | List of authors                              |

---

### 2.2 `system` Block

Top-level block. One or more per project. One possible realization of your
project, be it a final product, one of your product variants, a prototype or a
testing setup.

```hcl
system "consumer-drone" {
  full_name = "Consumer quadcopter drone"
  tags        = ["product", "drone", "v1"]

  instance "flight-controller" { /* ... */ }
  instance "propulsion"        { /* ... */ }

  connection "fc-to-prop" { /* ... */ }
}
```

| Attribute     | Type         | Required | Default | Description                |
| ------------- | ------------ | -------- | ------- | -------------------------- |
| _label_       | string       | **yes**  | —       | Unique system identifier   |
| `full_name` | string       | no       | `""`    | Full official name, expanding abbreviations |
| `icon`        | string       | no       | `""`    | Optional [Lucide](https://lucide.dev) icon name (e.g. `"microchip"`, `"server"`, `"wifi"`); an unknown name renders `package` |
| `tags`        | list(string) | no       | `[]`    | Filtering tags             |

**Children:** `instance`, `connection`

---

### 2.3 `component` Block

Represents a reusable physical or logical building block. Defined at the top
level, instantiated inside a system or parent component using the `instance`
block. Components declare their external interface via `port` blocks; ports are
allowed on both leaf and non-leaf components.

```hcl
component "flight-controller" {
  full_name = "Central flight management unit"
  tags        = ["electronics", "compute"]
  level       = 1
  leaf        = false

  port "dshot" {
    protocol = "dshot600"
    role     = "provider"
    /* ... */
  }

  instance "mcu" { /* ... */ }
  instance "imu" { /* ... */ }

  connection "spi-bus" { /* ... */ }
}
```

#### Attributes

| Attribute     | Type         | Required | Default          | Description                                                                |
| ------------- | ------------ | -------- | ---------------- | ---------------------------------------------------------------------------|
| _label_       | string       | **yes**  | —                | Unique identifier within parent scope (or unique top-level label)          |
| `full_name` | string       | no       | `""`             | Full official name, expanding abbreviations                                                 |
| `icon`        | string       | no       | `""`             | Optional [Lucide](https://lucide.dev) icon name (e.g. `"microchip"`, `"server"`, `"wifi"`); an unknown name renders `package` |
| `color`       | string       | no       | `""`             | Optional model color, drawn as the outline and icon on diagrams: `"blue"`, `"teal"`, `"green"`, `"amber"`, `"red"`, `"violet"` or `"magenta"`. Anything else draws uncolored, with warning W024 |
| `border`      | string       | no       | `"solid"`        | Optional border style for diagrams: `"solid"`, `"dashed"`, or `"dotted"` |
| `font`        | string       | no       | `"unstyled"`     | Optional single-word font style for diagram labels: `"bold"`, `"italic"`, `"underline"` |
| `tags`        | list(string) | no       | `[]`             | Filtering tags                                                             |
| `level`       | integer      | no       | parent level + 1 | Abstraction level                                                          |
| `leaf`        | bool         | no       | `false`          | If `true`, component is atomic — may not contain child `instance`s        |

**Children:** `port` (any), `instance` (if not leaf), `connection` (if not
leaf, between child instances)

---

### 2.4 `instance` Block

`component` definitions can be pulled into a system or parent component via the
`instance` block.

```hcl
# main.hcl - top-level component definition
component "flight-controller" {
  full_name = "Main flight computer"
  tags        = ["electronics", "compute"]
  leaf        = false

  port "motor-out" { protocol = "dshot600"; role = "provider" }
  instance "mcu" { /* ... */ }
  connection "spi-bus" { /* ... */ }
}
```

Inside a system (or parent component), reference it by label:

```hcl
system "quadcopter" {
  # Instantiate the top-level component by label.
  # The label at the usage site ("fc") becomes the component's name in this system.
  instance "fc" {
    source = "flight-controller"
  }

  # Or keep the same name:
  instance "flight-controller" {
    source = "flight-controller"
  }
}
```

| Attribute | Type   | Required | Default | Description                                              |
| --------- | ------ | -------- | ------- | -------------------------------------------------------- |
| _label_   | string | **yes**  | —       | Unique identifier within the parent scope                |
| `source`  | string | **yes**  | —       | Label of the top-level `component` to instantiate        |

**Children:** None — an `instance` block carries only `source`.

**Rules:**

- `source` is a **label reference** to a top-level `component`, not a file path.
  Resolution happens during the resolution pass.
- A top-level component can itself contain child instances with `source`
  references to other top-level components.
- Circular `source` chains are detected and produce error E013.
- `source` references an undefined top-level component → error E014.
- No keys other than `source` are allowed in an `instance` block → error E012.
- **Top-level components may not contain `connection` blocks that reference
  siblings outside their own tree.** Connections inside a top-level component
  wire its own children — they cannot reference components from the system that
  sources them. (Connections at the system level wire sourced components
  together.)
- Top-level components that are not referenced by any `source` in any system
  produce warning W012 (orphan top-level component).
- Duplicate top-level component labels across files are an error (E001 — same
  scope, same block type).
- Top-level components are **not** included in scoring or view rendering unless
  they are sourced into a system.

---

### 2.5 `protocol` Block

Top-level block in the system model file. Defines a protocol schema that can be
referenced by multiple ports across components.

```hcl
protocol "spi" {
  full_name = "Serial Peripheral Interface"
  tags        = ["electronics", "serial", "bus"]
  roles       = ["provider", "consumer"]

  message "transaction" {
    full_name = "SPI transfer frame"
    field "cs"   { type = "uint8";  full_name = "Chip select line" }
    field "data" { type = "bytes";  full_name = "Payload"          }
  }
}
```

| Attribute     | Type         | Required | Default                             | Description                                      |
| ------------- | ------------ | -------- | ----------------------------------- | ------------------------------------------------ |
| _label_       | string       | **yes**  | —                                   | Unique protocol identifier across the project    |
| `full_name` | string       | no       | `""`                                | Full official name, expanding abbreviations                       |
| `tags`        | list(string) | no       | `[]`                                | Filtering tags                                   |
| `roles`       | list(string) | no       | `[]`                                | Valid port roles permitted by this protocol (empty = any) |
| `leaf`        | bool         | no       | `false`                             | Whether the protocol is concrete enough to need no further realization (like `component.leaf`) |
| `encapsulates` | list(string) | no      | `[]`                                | Labels of top-level protocols this protocol can carry as payload (e.g. `http` carries `fund-transfer`) |

`encapsulates` states a compatibility rule between protocol types,
independently of any connection. Entries must name top-level `protocol`
blocks (`W022`). A protocol may list itself, and two protocols may list each
other: a VPN runs over IP and also carries IP. [§4](#realization-validation)
describes how `encapsulates` and `leaf` are used.

```hcl
protocol "ip" {
  encapsulates = ["vpn"]
}

protocol "vpn" {
  encapsulates = ["ip"]
}
```

**Children:** `message`

---

### 2.6 `port` Block

Defined inside a `component`. Declares a typed connection point exposed by that
component. A port binds to a protocol via its `protocol` attribute (referencing
a top-level `protocol` block or specifying a freeform protocol name).

Ports carry only port-specific realization metadata (`protocol`, `role`,
`external`, `required`). All message and interface payload definitions belong
strictly inside `protocol` blocks.

```hcl
port "spi" {
  full_name = "SPI master interface"
  protocol    = "spi"      # references top-level protocol "spi"
  role        = "master"   # must match one of the roles declared on protocol "spi"
  external    = true       # public boundary port (expected to connect outside this component)
  required    = true       # mandatory to be connected when instantiated in a system
  tags        = ["electronics", "data"]
}
```

| Attribute     | Type         | Required | Default  | Description                                                                     |
| ------------- | ------------ | -------- | -------- | ------------------------------------------------------------------------------- |
| _label_       | string       | **yes**  | —        | Unique identifier within the parent component                                   |
| `protocol`    | string       | no       | `""`     | Reference to a top-level `protocol` label, or a free-form protocol name         |
| `role`        | string       | no       | —        | Role string; validated against referenced protocol's `roles` if specified       |
| `external`    | bool         | no       | `false`  | Whether this port is an external interface point intended for outside wiring    |
| `required`    | bool         | no       | `true`   | Whether this port must be connected when instantiated inside an outer system    |
| `full_name` | string       | no       | `""`     | Full official name, expanding abbreviations                                                      |
| `tags`        | list(string) | no       | `[]`     | Filtering tags                                                                  |

**Children:** None

#### Proxy ports (inferred ports)

A `port` on a non-leaf component may omit `protocol` and `role` to declare a
boundary without declaring its own type. Such a port is a **proxy port**: its
`protocol` and `role` are inherited from its delegation target (see §2.7),
transitively along the delegation chain. Only `protocol` and `role` are
inherited; `external` / `required` stay declared, and scoring, direction
inference ([§6.1](SPEC/view-rendering.md)), and W008/W009 read the inherited values.

Rules:

- Omission without a delegation edge keeps today's meaning (undefined →
  incomplete). Omission *with* a delegation edge means "inferred". This makes
  the feature opt-in and backward compatible.
- An inferred port MUST have `external = true` and MUST live on a non-leaf
  component (`leaf = false`). A leaf has no children to delegate to; an
  internal proxy is a contradiction. Violations are `E022`.
- Explicit ports (with `protocol`/`role` written out) keep today's assembly
  semantics untouched.

---

### 2.7 `connection` Block

Defined inside a `system` or `component`. Wires components and ports together
across any hierarchy level.

#### Connection Placement Rule

A `connection` block belongs to the enclosing scope that orchestrates the
communication between endpoints. It must be specified in the **Lowest Common
Ancestor (LCA)** component or `system` enclosing both endpoints (or an ancestor
above it). A connection cannot be placed inside a child component referencing a
sibling or outside component.

#### Addressing & Resolution

The `from` and `to` fields accept UNIX-style port path references evaluated relative
to the block declaring the connection (e.g. `mcu/spi`, `sensors/imu/spi`,
`../sibling/port`, `/system/comp/port`, `./api` for the declaring scope's own
port). Protocol and role
compatibility is validated at resolution time. The connection carries no
messages and no direction — both are derived from the connected ports.

#### Delegation connections

A **delegation connection** is an ordinary `connection` block declared inside
the component that owns the outer port, with exactly one endpoint naming the
owner itself (`./port`) and the other naming a child port. Either `from` or `to`
may be the self endpoint. Self-to-self and child-to-child edges in the same
scope are assembly, not delegation.

```hcl
component "weather-service" {
  port "api" { external = true }
  instance "proxy" { source = "reverse-proxy" }
  connection "api-delegation" {
    from = "./api"
    to   = "proxy/http"
  }
}
```

The LCA of a delegation connection is the owner itself, so it MUST be declared
inside the owning component; placing it elsewhere is `E015`. Delegation is
local by construction and can never leak to the top-level system. A delegation
edge MUST NOT declare `realized_by` and MUST NOT appear in anyone's
`realized_by` (delegation relates port to port within one component, while
`realized_by` relates connection to connection across levels). Deep bypass from
outside (e.g. `to = "weather-service/proxy/http"` alongside the clean
`to = "weather-service/api"`) stays legal.

```hcl
component "flight-controller" {
  instance "mcu" {
    source = "mcu"
  }
}

component "mcu" {
  port "spi" { protocol = "spi"; role = "provider"; external = true }
}

component "imu" {
  port "spi" { protocol = "spi"; role = "consumer"; external = true }
}

system "drone" {
  instance "flight-controller" {
    source = "flight-controller"
  }

  instance "imu" {
    source = "imu"
  }

  # Declared in system "drone" (the Lowest Common Ancestor of 'mcu' and 'imu')
  connection "spi-bus" {
    full_name  = "SPI link between MCU and IMU across hierarchy levels"
    tags         = ["electronics", "data"]
    level        = 2
    from         = "flight-controller/mcu/spi"
    to           = "imu/spi"
  }
}
```

| Attribute      | Type         | Required | Default          | Description                                                    |
| -------------- | ------------ | -------- | ---------------- | -------------------------------------------------------------- |
| _label_        | string       | **yes**  | —                | Unique identifier within parent scope                          |
| `from`         | string       | **yes**  | —                | `"comp/port"` or relative path from declaring scope ending in a port |
| `to`           | string       | **yes**  | —                | `"comp/port"` or relative path from declaring scope ending in a port |
| `full_name`  | string       | no       | `""`             | Full official name, expanding abbreviations                                     |
| `tags`         | list(string) | no       | `[]`             | Filtering tags                                                 |
| `level`        | integer      | no       | parent level + 1 | Abstraction level                                              |

| `realized_by`  | list(string) | no       | `[]`             | Paths to connections that realize this connection at the same or a lower level of abstraction (see §3) |

`realized_by` is top-down (the higher-level connection declares how it is
realized) and may point into other scopes of the same system. The listed
connections together link `from` to `to`, and each of them can carry this
connection's protocol (see [§4](#realization-validation)). They can be a lower
layer between the same two components, a route through other components, or a mix
of the two.

```hcl
system "banking" {
  connection "fund-transfer" {
    from        = "bank-a/payment"
    to          = "bank-b/payment"
    realized_by = ["http-request"]
  }

  connection "http-request" {
    from = "bank-a/http"
    to   = "bank-b/http"
  }
}
```

Here a request from a client to a server passes through a router:

```hcl
system "network" {
  connection "request" {
    from        = "client/http"
    to          = "server/http"
    realized_by = ["cable-1", "cable-2"]
  }

  connection "cable-1" {
    from = "client/eth"
    to   = "router/in"
  }

  connection "cable-2" {
    from = "router/out"
    to   = "server/eth"
  }
}
```

**No `direction` attribute** — direction is inferred from the `role` values of
the connected ports (see [view rendering](SPEC/view-rendering.md) §6.1).

**No child blocks** — messages belong exclusively to `protocol` blocks, not connections or ports.

---

### 2.8 `message` Block

Defined inside a `protocol` block. Represents a discrete unit of information
exchanged over that protocol.

```hcl
message "position-report" {
  full_name = "Periodic GPS position update"
  tags        = ["telemetry", "gps"]
  level       = 1

  field "latitude"  { type = "float64"; unit = "deg"; full_name = "WGS84 latitude"  }
  field "longitude" { type = "float64"; unit = "deg"; full_name = "WGS84 longitude" }
  field "altitude"  { type = "float64"; unit = "m";   full_name = "Altitude MSL"    }
  field "timestamp" { type = "uint64";  unit = "ms";  full_name = "Unix timestamp"  }
}
```

| Attribute     | Type         | Required | Default      | Description                                      |
| ------------- | ------------ | -------- | ------------ | ------------------------------------------------ |
| _label_       | string       | **yes**  | —            | Unique identifier within the parent protocol     |
| `full_name` | string       | no       | `""`         | Full official name, expanding abbreviations                       |
| `tags`        | list(string) | no       | `[]`         | Filtering tags                                   |
| `level`       | integer      | no       | parent level | Abstraction level                                |

**Children:** `field`

---

### 2.9 `field` Block

Defined inside a `message`. Describes a single data element.

```hcl
field "altitude" {
  type        = "float64"
  unit        = "m"
  full_name = "Altitude above mean sea level"
  required    = true
}
```

| Attribute     | Type   | Required | Default | Description                                                                   |
| ------------- | ------ | -------- | ------- | ----------------------------------------------------------------------------- |
| _label_       | string | **yes**  | —       | Unique field name within parent message                                       |
| `type`        | string | **yes**  | —       | Free-form type string (e.g. `"uint8"`, `"string"`, `"bool"`, `"enum(A,B,C)"`) |
| `full_name` | string | no       | `""`    | Full official name, expanding abbreviations                                                    |
| `unit`        | string | no       | `""`    | Physical unit (e.g. `"m"`, `"Hz"`, `"V"`)                                     |
| `required`    | bool   | no       | `true`  | Whether the field is mandatory in the message                                 |

---

### 2.10 `view` Block

Top-level block defined in files under `views/`.
Defines a visual perspective on a system: which components are placed on the
canvas and where. Each file under `views/` holds exactly one `view` block
whose label matches the filename (`views/overview.hcl` -> `view "overview"`).
Every `node` path is resolved against the model (see §3); dangling paths emit a
warning (W016), and so do boxes and notes without a size (W029). `annotation` blocks are used to add additional comments to the view.

```hcl
view "overview" {
  system = "mini-drone"

  node "mini-drone/flight-controller" {
    x      = 20
    y      = 50
    width  = 100
    height = 50
  }

  node "mini-drone/battery" {
    x      = 20
    y      = 150
    width  = 100
    height = 50
  }

  annotation {
    x    = 20
    y    = 100
    text = "Some comment about the view"
  }
}
```

**`node` sub-block (one per placed component):**

| Attribute    | Type   | Required | Default  | Description                                          |
| ------------ | ------ | -------- | -------- | ---------------------------------------------------- |
| `x`          | number | yes      | —        | X coordinate on canvas                               |
| `y`          | number | yes      | —        | Y coordinate on canvas                               |
| `width`      | number | no       | —        | Box width in world units                             |
| `height`     | number | no       | —        | Box height in world units                            |
| `text_align` | string | no       | —        | Label placement (`center`, `top-center`, `top-left`) |
| `font_size`  | string | no       | `medium` | Label size (`small`, `medium`, `large`, `xl`)        |

`font_size` sets how large the node's label is drawn in this view only, so
the same component can read as a heading in an overview and stay small in a
detailed view. `medium` is the size labels have always had; it is never
written out by the editor, so a view only gains `font_size` once a label is
resized. Any other value is a parse error.

A part is always drawn above the component around it. At the same depth, the box
whose `node` block comes later is on top, and canonical output keeps the blocks
in this order. If a component has several `node` blocks, only the last one counts.

A `node` may carry nested `port` blocks (zero or more) customizing how a port
looks in this view: pinning its dot to an exact outline spot, and/or showing
it. Ports without a `side` fall back to the role default (consumers left,
providers right, peers bottom).

A port is drawn in a view when a drawn connection names it. `visible = true`
also draws it when no connection in the view does — e.g. a view outlining a
component's public interface without naming its eventual consumers.

```hcl
node "mini-drone/flight-controller" {
  x      = 20
  y      = 50
  width  = 100
  height = 50

  port "dshot" {
    side   = "right"
    offset = 0.75
  }
}
```

| Attribute | Type   | Required | Default | Description                                             |
| --------- | ------ | -------- | ------- | ------------------------------------------------------- |
| `side`    | string | no       | —       | Outline side (`top`, `bottom`, `left`, `right`)         |
| `offset`  | number | no       | `0.5`   | Position along the side, 0..1 (clamped; 0 = top/left end) |
| `visible` | bool   | no       | `false` | Show the port even when no drawn connection names it    |

```hcl
node "mini-drone/flight-controller" {
  x = 20
  y = 50

  # Unconnected in this view, shown as part of the public interface.
  port "debug-uart" {
    visible = true
  }
}
```

A `port` block inside a `node` may also customize a *projected port* (see
[§6.4](SPEC/view-rendering.md)). The port label is then the view-local projected name
`<relative-component-path>/<original-port-name>` — for example `B/input` or
`B/C/input` inside `node "sys/A"` — resolved against that node's component in
that view only. It carries the same `side`/`offset` semantics and does not
declare a system port:

```hcl
node "sys/A" {
  x = 20
  y = 50

  # Projected port: descendant B's port "input", shown on ancestor A.
  port "B/input" {
    side   = "right"
    offset = 0.25
  }
}
```

Projected-port customization is per-view presentation metadata, like
`annotation` blocks: it never modifies the original port and never affects
system connectivity. A stale entry whose projected port no longer resolves
(renamed or removed descendant or port) is ignored, like a stale `node` path
(W016). See [§6.5](SPEC/view-rendering.md) for the full rules.

Optional `filter` sub-block — a **coverage contract**, not a selection.
Layout stays hand-placed (`node` blocks); the filter states which components
the view must show, and the compiler warns when the diagram drifts from the
model. Only `include_tags` is implemented; the other attributes are parsed and
round-tripped but not applied yet (see §7).

| Attribute       | Type         | Required | Default          | Description                                                               |
| --------------- | ------------ | -------- | ---------------- | ------------------------------------------------------------------------- |
| `include_tags`  | list(string) | no       | `[]` (none)      | Every component of the view's system having ≥1 of these tags must be placed as a `node` (W023) |
| `exclude_tags`  | list(string) | no       | `[]`             | Exclude entities having any of these tags                                 |
| `max_level`     | integer      | no       | `∞`              | Maximum abstraction level to display                                      |
| `components`    | list(string) | no       | `[]` (all)       | Whitelist of component labels to include (renames keep it in step)       |
| `show_messages` | bool         | no       | `true`           | Whether to list messages (from connected ports) as connection edge labels |

**`connection` sub-block (zero or more per view):**

Per-view visibility for one system connection, keyed by the
connection's name within its system. A connection is drawn when both
endpoint components are placed in the view, belong to the view's system,
and the connection is not hidden. Copies of one declaration (each instance
clones its definition's connections) share a name and hide together; two
different declarations sharing a name in one system are rejected (E001).
The same block also controls *projected connections* (see [§6.2](SPEC/view-rendering.md)): when the
actual endpoints are hidden but their nearest visible ancestors are placed,
the connection is drawn between those ancestors under its original name, and
`hidden` applies to that projected rendering. Edge routing follows the port
dots on the canvas.

| Attribute | Type | Required | Default | Description                                           |
| --------- | ---- | -------- | ------- | ----------------------------------------------------- |
| `hidden`  | bool | no       | `false` | When `true`, the connection is not drawn in this view |

- `hidden` is omitted from canonical output when `false`.
- Hiding is per-view and survives an endpoint component being removed from
  the view and placed again.
- Unknown attributes are rejected (E000), as in every other block.

**`annotation` sub-block (zero or more per view):**

A free-standing text note placed at an absolute position on the canvas. Unlike
`node`, an `annotation` block has **no label** and holds no reference into the
model — it is pure view-level metadata, persisted in `views/*.hcl` and never
written to the system model. Because it references nothing, it is not resolved
or validated and emits no diagnostics.

| Attribute | Type   | Required | Default | Description                                        |
| --------- | ------ | -------- | ------- | -------------------------------------------------- |
| `x`       | number | no       | `0`     | X coordinate on canvas (absolute, world units)     |
| `y`       | number | no       | `0`     | Y coordinate on canvas (absolute, world units)     |
| `text`    | string | no       | `""`    | Note text; may contain `\n` for a multi-line label |
| `scale`   | number | no       | `1.0`   | Font size multiplier (`1.0` = 100%)                |

- `x`/`y` are **absolute** canvas coordinates, not offsets relative to any
  component; annotations do not move when the components near them move.
- `scale` is omitted from canonical output when it equals the `1.0` default.
- Annotations are emitted sorted by `text`, keeping canonical output stable.
- Unknown attributes are rejected (E000), as in every other block.

---

### 2.11 `docs/` Folder

Markdown files under `docs/` document components and systems (`docs/plane.md` ↔ `component "plane"` or `system "plane"`, matched by label). The compiler checks their presence: a component definition or system without a matching doc file emits a `W018` warning (see `SPEC/diagnostics/W018.md`). Doc content itself is never parsed — only the filename matters.

---

## 3. Reference Resolution

> **Impl:** see [Resolution pass](SPEC/models.md#resolution-pass) in models.md.

Block labels (`system`, `component`, `instance`, `port`, `connection`,
`protocol`, `message`, `field`, `view`) must be non-empty and must not contain
`/`. `/` is reserved as the path separator. A label containing `/` is never
treated as a single segment — it is split during path resolution and therefore
fails to resolve — and mutations refuse it outright. Violations are rejected
with `E004`. This guarantees a
projected name such as `B/input` can never collide with a real single label.

All references use **name-based or UNIX-style path notation**:

| Context                                           | Reference resolves to                                                  |
| ------------------------------------------------- | ---------------------------------------------------------------------- |
| `port.protocol`                                   | Top-level `protocol` label (or freeform protocol name if undefined)    |
| `connection.from` / `connection.to` (`comp/port`) | Component path + named `port` on target component                      |
| `connection.from` / `connection.to` (nested path) | Relative (`../sibling/port`, `a/b/port`) or absolute port path from scope |
| `connection.from` / `connection.to` (self port) | `"./port"` names a port on the declaring scope itself (delegation only) |

| `encapsulates` (protocol)                         | Top-level `protocol` labels                                            |
| `connection.realized_by`                          | `connection` path; the last segment is always a connection label       |
| `instance.source`                                | Top-level `component` label                                            |
| `view.system`                                     | Top-level `system` label                                               |

Projected port names (`<relative-component-path>/<original-port-name>`, see
[§6.4](SPEC/view-rendering.md)) are view-local only. They are resolved against a visible ancestor in a
specific view for rendering purposes and are never valid as `connection.from` /
`connection.to` endpoints, `realized_by` entries, or any other system-model
reference. Only ports declared in `component` blocks exist in the system model.
Delegation dots use the plain outer label (e.g. `api`), so they can never
collide with `/`-containing projected names (see `E004`).

### Delegation chain resolution

Delegation chains resolve transitively, bottom-up along the instance tree,
iteratively (no recursion). Each hop descends one hierarchy level. The chain's
type is the type of its terminal explicit port; if the terminal port is
freeform/undefined, the whole chain is undefined. A resolver MUST abort past
**1024 hops** with `E021`. Each hop strictly increases tree depth, so cycles are
structurally impossible and the cap never fires on a hand-written model; it
exists as a termination and stack-safety guard for generated or pathological
nesting. An unresolvable hop reports today's endpoint diagnostics (E003/E011)
and leaves the outer port uninferred.

### `realized_by` reference syntax

A `realized_by` entry is a UNIX-style path whose **last segment is always a
connection label**. The segments before it, if any, name a component (or the
system) and are resolved exactly like the component part of a `from`/`to`
endpoint, starting from the scope that declares the connection. Because the
last segment is always the connection, there is no port-versus-component
ambiguity as in endpoint paths.

| Entry                            | Resolves to                                                                 |
| -------------------------------- | --------------------------------------------------------------------------- |
| `"tls-session"`                  | Connection declared in the same scope (sibling).                            |
| `"bank-a/http-request"`          | Connection declared inside the child instance `bank-a`. Deeper nesting works: `"bank-a/stack/tcp-stream"`. |
| `"../uplink"`                    | Connection declared in the parent scope.                                    |
| `"./tls-session"`                | Same as the bare label.                                                     |
| `"/banking/tls-session"`         | Connection declared directly in system `banking`.                           |
| `"/banking/bank-a/http-request"` | Connection declared inside instance `bank-a` of system `banking`.           |

- `.` is the current scope and `..` goes one scope up; `..` above a system or a
  top-level definition is an error.
- An absolute path starts with a system label. A path of only a system label is
  not a connection reference.
- The target must belong to the same system, or to the same top-level
  definition tree, as the declaring connection.
- Every instance gets its own copy of the connections declared in its
  definition, so a relative reference inside a definition resolves within each
  copy independently.
- An unresolvable entry is `E017`. Duplicates collapse to one. The
  `realized_by` graph must be acyclic (`E018`).
- Canonical output keeps a bare label when the target is declared in the same
  scope; other targets are written as absolute (or definition-relative) paths.
  Entries are sorted.

> **Status:** the attributes parse, are stored on the model and serialize.
> Resolution of `realized_by` is implemented (`E017`–`E019`), and so are the
> realization warnings `W019`, `W020` and `W021` (see §4). The canonical
> rewriting of entries in serialized output is not yet implemented; until then
> entries are written as declared.

---

## 4. Validation Rules

> **Impl:** validation operates on the
> [resolved `Model`](SPEC/models.md#resolved-model). Errors/warnings are
> collected as `Diagnostic` values during the
> [resolution pass](SPEC/models.md#resolution-pass).

Each diagnostic code is documented in its own file under
[`SPEC/diagnostics/`](SPEC/diagnostics/) (e.g. `E001.md`, `W003.md`). Error
codes (`Exxx`) halt compilation; warning codes (`Wxxx`) are non-blocking.
Every diagnostic about a block reports the `file` and `line` of that block
(see [Location](SPEC/diagnostics.md#location)).

### Warning Levels

> **Impl:** see [warning levels](SPEC/warning-levels.md) — the `WarningLevel`
> ordering and the gating rule; each code declares its level in `SPEC/diagnostics/W*.md`.

Every warning declares the least-detailed spec level it belongs to —
`business`, `architectural`, or `component`. The selected warning level gates
which warnings are reported: `business`-level warnings appear everywhere and
`component`-level warnings only in component-level specs. Errors are never
gated, so an incomplete spec still compiles at every level.

### Locality of Component Verification

Rhizome supports verifying components in isolation (e.g. library components or
unit-level checks) vs. verifying a fully instantiated system:

1. **Component in Isolation:**
   - Unconnected ports with `external = true` are **expected** to be open (they form the component's public interface). No unused port warning (W010) is emitted for them.
   - Unconnected ports with `external = false` (internal ports) that are not wired between subcomponents emit W010.
2. **System Instantiation:**
   - When a component is instantiated inside a `system` or parent composite component, any port with `external = true` and `required = true` **must** be connected by the enclosing system/ancestor.
   - Unconnected required external ports emit warning W010 (or error in strict mode).

### Connection Placement Validation
- A connection must be declared within the Lowest Common Ancestor (LCA) enclosing both `from` and `to` endpoints, or an ancestor above it.
- Declaring a connection inside a child component that references sibling or external components is an error (E011/E015).
- A delegation connection's LCA is its owner: exactly one endpoint is `./port`
  on the declaring scope, so it MUST be declared inside the owning component.

### Connection Endpoint Typing
- A connection `from`/`to` value names a port path such as `comp/port`, or a
  self port `./port` for delegation. Resolution reports E003 when an endpoint names a component without naming one of its ports (a bare `"api"` stays E003; only `"./api"` names the owner's own port). Protocol and role checks (W008/W009), completeness (W019), and direction inference ([§6](SPEC/view-rendering.md)) read the named ports; for inferred proxy ports they read the inherited values.

### Delegation Validation

- **Exclusivity (`E022`):** an inferred port MUST appear as the self-endpoint in
exactly one connection inside its owner (D1: zero → dangling proxy, more than
one → fan-out). A delegation target MUST NOT appear in any other connection
inside the same owner (D2: double-driven). Fan-out with behavior (e.g. a
load-balancer) MUST be modeled explicitly as a Full Port with declared
`protocol`/`role` plus ordinary assembly wiring, never via omission.
- **Shape (`E022`):** inferred ports require `external = true` and a non-leaf
owner. Delegation inside `leaf = true` is an error.
- **Depth (`E021`):** chains abort past 1024 hops.
- **Compatibility:** W008/W009 are skipped *between* delegation ends (identity,
not complementarity). Assembly edges touching the outer port from outside are
checked normally using inherited values.
- **W010:** delegation satisfies both sides: the inner port is wired from inside,
the outer port from outside via assembly. The chain as a whole is complete.
- **Realization:** delegation edges MUST NOT declare `realized_by` and MUST NOT
appear in `realized_by` (see `E019`); they do not participate in W019/W020/W021.

### Realization Validation

Checked for every connection `A` with a resolved `realized_by` list, and each
connection `B` in it (`B` realizes `A`). Connections without `realized_by` are
skipped. If a `B` has a list of its own, that list is checked separately.

- **Linking both ends (`W020`, architectural):** every `B` must be on a **route**
  from the `from` component of `A` to its `to` component. A route is a sequence of
  listed connections in which each starts at the place where the previous one
  ended. It can follow a connection in either direction and uses it at most once,
  but it may come back to a component. There can be several routes, such as two
  parallel links. The compiler reports one `W020` per `A` and names the
  connections that are on no route.

  Two endpoints are at the same **place** when they are on the same component. An
  endpoint on a component also stands for everything inside it: if `A` or any
  listed connection has an endpoint on `server`, then `server` and all its
  descendants are one place. Otherwise `server/app` and `server/database` are two
  places, and a route needs a connection between them. Containment is checked
  through component parent links, not `level`.
- **Protocol compatibility (`W021`, architectural):** if `A` has protocol `P` and
  `B` has protocol `Q` (see `Model::connection_protocol`), then `Q` must be `P`
  itself, or `Q.encapsulates` must contain `P`. The check is skipped when either
  protocol is undefined. If `B` uses the same protocol as `A`, as on either side
  of an HTTP proxy, it needs a `realized_by` of its own, because the protocol of
  `A` is never a leaf (`E019`).

Both warnings are reported at the architectural warning level and above.

### Completeness Validation

Checked for every connection `c` (`W019`, architectural). A connection is
**complete** when its protocol is a leaf protocol, or when it has `realized_by`
entries and every one of them is complete:

- A connection whose protocol is undefined is always incomplete. This covers
  endpoints with differing protocols and an undefined protocol.
- A non-leaf protocol without `realized_by` is incomplete.
- `W019` is reported on every incomplete connection, including the connections
  in a realization chain. Its message names the first incomplete connection in
  the chain (the root cause) when there is one.

The computation is `rhizome_core::validate::connection_completeness`, which
returns a `Completeness` value per connection. Consumers such as the web
inspector read that result rather than reimplementing the rule.

A connection on a leaf protocol that also declares `realized_by` is `E019`, not
`W019`.

The completeness check is a warning like the realization checks: an incomplete
chain does not stop compilation. The two do not affect each other: a list with a
missing hop raises `W020`, but the connection is still complete when every
connection in the list is.

### Projection Has No Validation Effect

Validation operates on the system graph only. Projected connections and
projected ports (see [§6](SPEC/view-rendering.md)) are view-level derivations and:

- introduce no new validation obligations,
- do not satisfy unconnected-port (W010) obligations at intermediate levels,
- do not participate in `realized_by` resolution (E017/E018/E019) or in the
  realization warnings (W019/W020/W021).

In particular, showing a low-level connection in a high-level view via
projection never requires artificial intermediate connections or forwarding
ports, and the absence of such intermediates is not a validation error.

---

## 5. Completion Scoring

> **Impl:** scoring iterates over `Model.components`, `Model.ports`,
> `Model.connections`, and `Model.messages`, see
> [resolved models](SPEC/models.md#resolved-model). The `leaf`,
> `children`, `ports`, `messages`, and `fields` fields on those structs provide
> all inputs needed.

The completion score quantifies how fully the system has been decomposed and
specified to leaf-level entities. Each entity is scored individually, then
aggregated.

### Per-Entity Completeness

| Entity                   | Complete (1.0)                                          | Partial (0.5)                                 | Incomplete (0.0)    |
| ------------------------ | ------------------------------------------------------- | --------------------------------------------- | ------------------- |
| **Component** (leaf)     | Has full_name AND all defined ports complete          | Has full_name but ≥1 port incomplete        | No full_name      |
| **Component** (non-leaf) | ≥1 child component, all children complete               | ≥1 child component, not all children complete | No child components |
| **Port**                 | Bound protocol has ≥1 message, all messages complete    | Bound protocol has ≥1 message, not all complete | No bound protocol or protocol has no messages |
| **Connection**           | Both sides name ports with matching `protocol` | Both sides name ports with differing `protocol` | Both sides name ports with undefined `protocol` |
| **Message**              | ≥1 field (defined inside a protocol)                    | —                                             | No fields           |

A leaf component with a full_name and no ports scores Complete (1.0) — ports
are optional detail. A port referencing a `protocol` block inherits that
protocol's messages for completeness scoring. An inferred proxy port scores via
its inherited protocol/messages exactly as if it had declared them. A delegation
connection scores as a connection (both ends typed by construction when inference
succeeds; incomplete only when the terminal port is undefined). Top-level protocol messages are
scored under the Messages category.

Projected connections and projected ports (see [§6](SPEC/view-rendering.md)) do not affect scoring.
Scoring iterates over system-model entities only; a projected rendering adds
no component, port, connection, or message to the score.

### Aggregate Score

$$\text{Score} = \frac{\sum_{i=1}^{N} s_i}{N} \times 100\%$$

Where $s_i$ is the per-entity completeness (0.0, 0.5, or 1.0) and $N$ is the
total number of components, ports, connections, and messages. Fields and the
system block itself are excluded from scoring.

### Output Format

```
Completion Report — consumer-drone
───────────────────────────────────
Components:   8/12 complete  (66.7%)
Ports:        4/8  complete  (50.0%)
Connections:  3/7  complete  (42.9%)
Messages:     5/10 complete  (50.0%)
───────────────────────────────────
Overall:      20/37           54.1%
```

---

## 6. Full Example

The preceding sections describe each block in isolation; here is how they fit
together. Below is a small system that shows the instance pattern in one
place:

```hcl
system "home-monitor" {
  full_name = "Smart home environmental monitoring node"
  tags        = ["iot", "data"]

  instance "broker" { source = "broker" }
  instance "controller" { source = "controller" }
  instance "sensor" { source = "temp-sensor" }

  connection "read-sensor" {
    full_name = "I2C acquisition from sensor to controller"
    from        = "/home-monitor/sensor/i2c"
    to          = "/home-monitor/controller/i2c-in"
  }

  connection "send-telemetry" {
    full_name = "MQTT upload from controller to cloud broker"
    from        = "/home-monitor/controller/mqtt-out"
    to          = "/home-monitor/broker/mqtt-in"
  }
}
```

---

## 7. Design Decisions & Future Considerations

| Decision                                                        | Rationale                                                                                                                                                                                                               |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connections declared in Lowest Common Ancestor (LCA) or higher  | Connects components across any hierarchy level cleanly while ensuring the connection belongs to the orchestrating ancestor, not either endpoint                                                                         |
| Reusable top-level `protocol` blocks                            | Extracts message and field schemas from individual components, enabling protocol reuse across ports and components                                                                                                      |
| Port `external` and `required` attributes                       | Enables locality of verification: components can be checked in isolation as reusable units without false unused-port warnings, while ensuring required interfaces are bound when instantiated in a system             |
| Connections name port paths (`comp/port`)                   | Port paths make protocol, role, and direction inference possible                                                                                                                                                  |
| Messages live exclusively on protocols, not components or ports | Messages represent communication exchanged between components across protocols; keeping schemas on protocols prevents duplication and makes components purely structural                                                 |
| Top-level components + `source` label reference                 | Keeps all files as valid, parseable rhizome files (no bare-body format). Reuses the existing flat-merge pipeline — `source` is resolved by label, no file I/O during resolution. Components can be reused across systems. |
| Direction inferred from port roles, not declared on connections | Eliminates a redundant field and makes role mismatches automatically detectable                                                                                                                                         |
| `type` on fields is a free-form string                          | Supports gradual specification — no type system to fight during early design                                                                                                                                            |
| `level` auto-increments from parent                             | Reduces boilerplate; explicit override still available                                                                                                                                                                  |
| Views are top-level blocks                                      | A view can reference any system; decoupled from the model itself                                                                                                                                                        |
| Protocol `encapsulates` is a name-based reference               | Captures protocol layering (Ethernet encapsulates TCP, TCP encapsulates HTTP) without deep nesting                                                                                                                     |
| Projected connections/ports are view-level derivations         | Shows low-level connections in high-level views without artificial intermediate connections or forwarding ports; preserves system model as source of truth, `realized_by` unchanged                                         |

**Out of scope for v1, currently non-goals. Candidates for v2:**

- Cross-system references and shared component libraries (cross-project imports)
- Component templates with attribute overriding at instantiation sites
- Constraint / requirement blocks linked to components
- Temporal / sequence diagrams (message ordering)
- Per-message direction on bidirectional ports
- Type-checked fields with a schema language
- Diffing / changelog between model versions
- View `filter` predicates beyond `include_tags` (`exclude_tags`,
  `max_level`, `components`, `show_messages`) — parsed but not applied yet

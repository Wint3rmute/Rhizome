# 0008: Flows

- **Status:** draft
- **Author:** @wint3rmute
- **Created:** 2026.12.18

## Motivation

Rhizome lacks process modeling capabilities. It shows the structure of the
system from different perspectives, but it cannot show how a process (or a
**flow**) is realised by the system.


Today the person giving the tour switches views, points at a connection
and explains what happens next. To leave the same tour for somebody else
they have to write down the directions or take a series of screenshots.

A **Flow** saves that tour in the project. Each step opens an existing
view, explains what happens and can draw attention to part of the diagram.
Several Flows can tell different stories on the same views.

## Design

### What is a Flow?

A Flow is a series of steps. Each step is assigned to a specific system view and
has a markdown comment describing what happens during the step. Additionally,
steps may select the elements of the view to be highlighted when the step is
active - both components and connections can be highlighted.

### Creating a Flow

In the app, open **Flows** in the project Navbar and choose **New Flow**. Give it
a name and pick the first view. If the project has no views yet, the app
offers to create one in Modeling.

The editor's left pane shows an ordered list of steps, the selected view and the
current step's title and Markdown description. Click an instance or a
connection on the canvas to highlight it. Click it again to remove it.
The same step can highlight several things. **Clear highlights** gives
the reader the whole view.

**Add step** inserts a step after the current one with the same view and
empty commentary and highlights. Changing the view on one step leaves the
others alone. The author can reorder, duplicate and delete steps. A copy
gets a fresh label. **Preview** starts at the selected step and returns
to it on exit.

Picking a connection here edits the step. Moving a component, changing a
filter or adding an annotation still happens in Modeling. Opening the
view there and coming back shows the new diagram in every step that uses it.

![Flows User Interface breakdown](./0008-flows-ui.excalidraw.png)

### Explore removal

Removing **Explore** is an intentional part of this proposal, as shown in the
UI sketch. The Explore navbar entry, command-palette command and workspace are
removed; **Flows** takes the navbar slot. The old route remains only as a
compatibility redirect.

Modeling remains the workspace for freely opening, panning and zooming views.
Its read-only mode takes over Explore's diagram browsing, documentation cards,
detail-view navigation, cinematic controls, embed action and view threads.
Inventory remains the full component-documentation browser. Flow playback does
not duplicate these capabilities.

Existing `/projects/<namespace>/<project>/explore?diagram=<view>` links redirect
to `/projects/<namespace>/<project>/modeling/<view>`. The redirect preserves
`revision`, `baseline` and `thread` query parameters; an unknown or deleted view
uses Modeling's normal fallback. Embed and Inventory links are unaffected. This
supersedes the Explore-specific history and thread behavior described in 0007.

### Project files

Each file under `flows/` holds one `flow` block. Its label matches the
filename, as for views. Here is `flows/mission-signal-check.hcl` for
`examples/drone/`.

```hcl
flow "mission-signal-check" {
  full_name   = "Drone mission signal check"
  description = "Follow control, sensor and video links across the drone systems."

  step "overview" {
    full_name   = "Drone and ground station"
    view        = "mission"
    description = "The mission system contains the drone and its operator's ground station."
  }

  step "control-link" {
    full_name   = "The operator sends a control command"
    view        = "mission"
    description = "The transmitter sends the command to the drone's radio receiver."

    highlight {
      connections = ["mission/drone-control"]
    }
  }

  step "receiver-control" {
    full_name   = "The receiver commands the flight controller"
    view        = "quadcopter"
    description = "The radio receiver passes the pilot's commands to the flight controller."

    highlight {
      connections = ["quadcopter/drone/rc-link"]
    }
  }

  step "motor-output" {
    full_name   = "The flight controller drives the ESC"
    view        = "quadcopter"
    description = "The flight controller sends DShot motor commands to the ESC."

    highlight {
      connections = ["quadcopter/drone/motor-control"]
    }
  }

  step "sensor-input" {
    full_name   = "The MCU reads the sensors"
    view        = "flight-controller"
    description = <<-MD
      The MCU reads the **IMU** over SPI.
      It reads the **barometer** over I2C.
    MD

    highlight {
      instances   = [
        "quadcopter/drone/flight-controller/mcu",
        "quadcopter/drone/flight-controller/imu",
        "quadcopter/drone/flight-controller/barometer",
      ]
      connections = [
        "quadcopter/drone/flight-controller/spi-imu",
        "quadcopter/drone/flight-controller/i2c-baro",
      ]
    }
  }

  step "video-output" {
    full_name   = "The ground station displays video"
    view        = "ground-control"
    description = "The ground station PC sends the video feed to the FPV goggles."

    highlight {
      connections = ["ground-control/video-downlink"]
    }
  }
}
```

The order of the `step` blocks is the reading order. The formatter and
the editor preserve it. Step labels are unique within a Flow and stay
with their steps on reorder. Both `flow` and `step` take an optional
`full_name` and Markdown `description`. The label doubles as the display
name when `full_name` is absent.

Every step names its `view` explicitly. The value is the project-local
view label. Moving `sensor-input` to the front of the example or opening it
directly still takes the reader to `flight-controller`. The view supplies
the system, so this Flow also moves between the `mission`, `quadcopter` and
`ground-control` systems in the same project.

### What gets highlighted

A step has at most one `highlight` block. Both lists default to empty.

| Attribute | What each entry names |
| --- | --- |
| `instances` | An instance path, written the same way as a view's `node` label |
| `connections` | The path to the owner followed by the connection label |

Both paths start with the view's system label. In the example,
`mission/drone-control` belongs to the `mission` system, while
`quadcopter/drone/flight-controller/spi-imu` belongs to that flight-controller
instance. If the same component occurs twice, the author can point at just one
occurrence and its internal connections.

The app resolves these references against the model and then looks for
their representation in the view. A connection drawn through projected
ports still represents the same connection. Highlight its visible route.
If the view hides the connection altogether, leave the view as the author
drew it and tell them which highlight is missing.

For a concrete projection case, `views/mission-projected.hcl` can place only
the two top-level instances:

```hcl
view "mission-projected" {
  system = "mission"

  node "mission/drone" {
    x = 100
    y = 900
  }

  node "mission/ground-station" {
    x = 300
    y = 900
  }
}
```

A step using this view can highlight `mission/drone-control`. Its transmitter
and radio-receiver endpoints project onto the visible ground-station and drone
ancestors, so the reader sees one route between those two nodes.


Switching a step to another view keeps the references so the author can
review any that no longer fit. The picker lists them alongside the visible
ones and offers to replace or remove each one.

### Reading a Flow

Open a Flow to start at its first step. The diagram takes the available
canvas space. A panel on the top-right shows the view name, step number,
title and rendered commentary.

**Previous** and **Next** move one step at a time. The left and right
arrow keys do the same when focus is outside a text field. **All steps**
jumps directly to any step. The last step offers **Finish**. Escape or
**Exit** returns to where the reader opened the Flow.

- With no highlights, fit the whole view. Otherwise outline the selected
  instances, emphasize selected connections and dim the rest. Leave
  endpoint labels readable so the reader can follow a handoff.
- On the same view keep the camera still if the next highlights already
  fit. For example, going from receiver-control to motor-output can just move
  the emphasis from one line to another.
- On a view change load the saved layout and frame the new targets.
  Readers can pan and zoom. Playback never writes the camera position,
  selection or emphasis back to the view.


**Copy link** uses the Flow and step labels, for example
`/projects/acme/drone-system/flows/mission-signal-check/sensor-input`.
Inserting a step before sensor-input leaves the link working. If the step has
since been deleted, show the Flow's step list with an explanation. The link
grants the same access as opening the project.

### Saving and sharing

Flows travel with the other project files in the browser, in folder mode
and in database mode. Include `flows/*.hcl` in discovery, the Code editor,
imports, exports and project snapshots. Opening a revision reads the Flow,
views and model from that revision together.

Anyone who can read the project can play its Flows. Editing follows the
same permissions, locking, undo and save behavior as editing views.
Renaming a view or model element in the app updates the affected step
references in the same edit. Before deleting one, list the steps that
use it. Changes made outside the app get the same checks on the next load.


## Diagnostics

The compiler checks references even when nobody opens the Flow. Proposed
codes follow the existing error and warning numbering.

| Code | Level | Condition |
| --- | --- | --- |
| E023 | Error | A Flow file has the wrong number of Flows or its label differs from the filename. |
| E024 | Error | Two steps in a Flow have the same label. |
| E025 | Error | A step omits its view or names an unknown view. |
| E026 | Error | A highlight fails to resolve to the requested kind of element in the view's system. |
| W025 | Warning | A Flow has no steps. |
| W026 | Warning | A step has no commentary. |
| W027 | Warning | A target exists but the view hides it. |

Report the file, Flow, step and offending reference. Skip target checks
when the view itself is missing. Visibility here means visibility in the
saved view, independent of the reader's zoom or window size.

A broken reference should still be repairable in the editor. If a view
is missing, show the commentary and a placeholder in place of the diagram.
If only some targets are visible, emphasize those that remain. If none
are visible, show the whole view with the warning. Keep navigation working
in all three cases.


## Scoring and views

The completion score and the view format stay as they are. Writing a
second tour of the flight controller adds no detail to the component itself.
A Flow stores no coordinates, screenshots or copies of view filters.

## Compatibility

Projects without a `flows/` directory compile and format as before.
The drone example's existing views, tags and system boundaries keep their
meaning. Flow steps add reading order without changing connection direction,
tags or filters. Removing Explore changes only the web UI, not project files;
existing embed and Inventory links remain valid.


## Alternatives

- A separate view per step works until somebody changes the layout.
  The author then has to repeat the change across all the copies.
- Ordered annotations on a view make a short tour easy but give it no
  natural home once the tour visits a second view.
- Deriving the steps from connections misses work done inside one
  component. It also cannot tell us whether a sensor check passed.
- Branches, loops and execution rules would make the reader choose a
  path through a workflow. For now an author can write a second Flow
  showing a failed sensor check and the return to the MCU.

## Open questions

- Should a step be able to point at a port, message or annotation as well?
- When two Flows share their first ten steps, is duplicating them enough
  or should one Flow be able to include another?
- Should a link shared during a design review pin the project revision?


## Implementation

1. Add Flow files to project discovery and storage. Parse, format and
   round-trip the example, including a reorder that changes reading order.
2. Resolve references and check visibility. Document the diagnostics in
   `SPEC/diagnostics/` and test missing, hidden and projected connections.
   Add `mission-projected` and verify that `mission/drone-control` highlights
   its projected route between the drone and ground station.
3. Add read-only playback and step links. Exercise the trip from mission to
   quadcopter, flight-controller and ground-control and back, checking that
   the saved views stay byte-for-byte unchanged.
4. Add authoring, selection, preview and rename handling. Test creating a
   Flow, reordering steps, undoing an edit and reopening the saved project.
5. Remove Explore and redirect its links. Move any read-only capabilities not
   already available in Modeling, and test diagram, revision, baseline and
   thread links.

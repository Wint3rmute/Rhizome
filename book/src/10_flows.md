# Flows

A **Flow** walks a reader through the project one step at a time. Each step
opens one of the project's views, explains what happens in Markdown, and can
highlight instances and connections on that view. Several Flows can tell
different stories on the same views. The design is in
[proposal 0008](proposals/0008-flows.md).

## Flow files

Each Flow is one file under `flows/`, holding one `flow` block. The file name
is the Flow's id (it appears in links), so the block takes no label, and its
`full_name` is the title the app shows. A file with a second `flow`, or a
labeled one, is an error (E023). Here is a shortened
`flows/mission-signal-check.hcl` from the drone example:

```hcl
flow {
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
}
```

The order of the `step` blocks is the reading order. Every step names its
`view` by label. A `highlight` block lists `instances` (paths written like a
view's `node` label) and `connections` (the owner's path followed by the
connection label). An optional `zoom` (0.5 to 10, default 1) zooms the
camera past its fit-to-screen framing of the step: `zoom = 2` shows the
step's targets twice as large.

## Playing a Flow

Open **Flows** in the project's navbar. The Flows are listed on the left,
with a search box; the first one plays on the right, and picking another
switches to it. **Previous** and
**Next** (or the arrow keys) move one step at a time and **All steps** jumps
to any step. The step's instances light up in a pulsing frame and its
connections pulse along their routes, and the camera keeps them clear of the
step card.

The **⋯** menu beside each Flow in the list holds **Copy link** and
**Delete**. The address bar always names the current step, for example
`/projects/acme/drone/flows/mission-signal-check/play/control-link`. Links
name the step by its label, so they keep working when steps are added or
moved.

## Editing a Flow

**New Flow** asks for a name and the first view and opens the new Flow for
editing. **Edit** on the player switches the same screen into edit mode at
the current step, and **Done** goes back to playing it.

- The left pane shows the Flow's title and its steps. Drag a step, or press
  Alt+↑/↓ on it, to move it. **+ New step** inserts a step after the current
  one on the same view, **Duplicate** copies it and **Delete step** removes
  it. **Delete Flow** removes the whole Flow (so does **Delete** in the
  list's **⋯** menu).
- The step card's title and Markdown description are editable in place. A
  new step's link label is made from its title (or `step-<n>`). Changing the
  title later keeps the label, so links stay valid.
- Click an instance or a connection on the canvas to highlight it, and click
  it again to remove it. The right pane lists what is highlighted, finds more
  through its search box, and **Clear highlights** shows the whole view. A
  highlight the view cannot show is listed with the reason; untick it to
  remove it.
- **Zoom** under the view sets the step's camera zoom, from 0.5x to 10x;
  1.0x fits the step to the screen, and **Reset** returns to it.
- **Change view** in the right pane opens a list of the project's views
  with its search box ready for typing; Enter takes the first match. The
  other steps keep their views.
- Both side panes resize and hide like the ones in Modeling, Inventory and
  Code.
- Ctrl+Z and Ctrl+Shift+Z undo and redo, together with edits made in
  Modeling and Inventory.

Moving components, changing filters and adding annotations still happens in
Modeling; every step that uses the view shows the change.

The editor writes the whole Flow file on every edit, in a canonical layout.
**Comments inside a Flow file are lost on the first edit in the editor.**
Keep notes about a Flow in its `description` instead.

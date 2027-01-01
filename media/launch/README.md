# Rhizome Product launch Video

Screenplay for the Rhizome product launch video.

## Core theme

Presentation of the Rhizome application as a butter-smooth 3D animation, comprising:

- Commentary about what problem Rhizome solves
- Visualisation of the core idea behind MBSE - system models
- Showcase of various Rhizome screens as gently rotating 3D slides, with floating arrows and annotations

## Design Style

Refer to DESIGN.md for style. Extend it with smooth 3D animation on a white background, with gentle drop shadows.

### Text

There's gonna be a lot of text in this video. I want it to be elegant, yet viral-style. It should appear sliding in and fading in from the right, then disappear to the left, making space for the next piece of text sliding in immediately. Rather fast pace, keep people reading, engaged.

Elegant large fonts. Solid colors matching DESIGN.md.

## Screenplay

### Intro

> Rhizome is a systems modeler. It lets you create a virtual model of your system and validate it, before you build anything.

// Text/commentary appears at the top of the screen, model system animation will take the bottom half.
// Model visualisations shall be **actual models from Rhizome app**, with a gentle grid behind them, also from Rhizome app

// System model animation starts. An unstructured, cramped cloud of the drone's
// components floats in the bottom half of the screen. Each small box shows only
// its icon and keeps its assigned component color throughout. Thin lines join
// the boxes as they weave past each other in a tight, restless cluster.

> With Rhizome, you no longer have to maintain:
>
> - Multiple architecture diagrams
> - Interface control documents
> - Knowledge bases for your agents

> Rhizome can draw diagrams of your model on different layers of abstraction..

// System model smoothly transitions to the `drone.hcl` view from the Drone examples:
// the cloud contracts, then boxes arc into place and grow in a wave.
// Each line slides to its ports and bends into its final route. Component
// names fade in as the bends form. Port and connection labels follow,
// then arrowheads appear as the lines settle.
// Hold the diagram for 1 second, then collapse into the cloud over 35 frames (30 fps).
// After 1 second of unstructured cloud view, next text segment.

> ..and from different engineering perspectives

// Cloud model smoothly transitions to the `flight-controller.hcl` view from the Drone examples.
// Its connections bend into place the same way as in the drone view.

> And when you modify your system, all of those things don't drift away..

// Checkboxes pop onto the top-left corners of the boxes, one by one from left to
// right, indicating that they undergo a verification process. Checkboxes stay in the model!

> Rhizome keeps them in sync

> and warns if you break anything!

// Two connection of the flight controller disappears. One of verification
// checkboxes turns into a warning on the component left loose, and the app's
// Diagnostics panel lists what the compiler says about them.

### Application

// As Diagnostics clears, pull straight back from the flight controller over
// 2 s to reveal the Modeling workspace with flight-controller.hcl open.
// Keep the nodes aligned as the toolbars and sidebars come into view.
// No cut or fade to white.
// Hold the full window in place as “This is Rhizome’s modeling interface” appears.
//
// Fade in subsequent screens gently. All screens slowly rotate about the vertical axis.
// There shall be a minimal shadow below each screenshot/video, as if it's levitating above a solid white surface.

// When described in screenplay, annotated arrows with labels shall appear, spinning in the same reference frame as the screenshots.

"This is Rhizome’s **modeling interface**."

// Hold the View inspector through the callouts, then switch to drone.hcl.
// The cursor drags gps-rcvr and radio-rx into a column above the battery.
// Show the connections following each move before switching to mission.hcl.
// Arrow from the left, pointing left panel "views & components browser ->"
// Arrow from the right, pointing on right panel "<- Inspector"
// Arrow from the bottom, pointing at the diagram canvas "system model"

"Behind every view is the same **code-based model**."

// HCL lines scroll in a minimalist window below the text

"Audit connections inside your system, see how business actions are broken down to low-level protocols"

// Connections interface video fades in, "homelab" project open
// Arrow from the left, pointing left panel "browse all connections in the system ->"
// Arrow from the right, pointing on right panel "<- inspect details of interfaces, connections, protocols"
// Arrow from the bottom, pointing at the diagram canvas "audit connection breakdowns"

// As the Connections interface slowly spins, connections transition through "home-uplink", "laptop-wan" and "vpn-network" at the end

"Describe business processes with Flows"

// Flows UI appears, with the "Private service access" opened.
// Sidebar is hidden. Full flow plays step by step, and the Flows UI disappears


"Batteries included"

// One slide: each point joins the list as soon as the one before has finished.

"- Live collaboration"

// Couple small silhouette/user icons appear around the text"

"- AI integration - write and check the model for you"

// Bot icons appears right from text, monospace text with "model a system from this spec: @attachment.pdf" appears below, typewriter style

"- Extensibility - JavaScript-based automation and validation"

// A couple of file icons with "JS" on them slide in, then rotating cogwheel icons appear on them, turning into green checkmarks, symbolising automation processes running

"- And we have Dark Mode"

// Sun icon appears on the right, turns into a moon icon with a "fade-out-and-spin" animation. At the same time, all colors swap for a dark theme - text, background, icons, whatever's there

### Ending

// The logo animation in the dark theme, centered at the top, and below it
// "One model. Every engineering perspective" (two lines). Fade to black.

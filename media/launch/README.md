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

"Rhizome is a systems modeler. Let me tell you what that means."

// Below the text, from here to the question about ground truth: a row of dots
// drifts apart, turns into wiki pages, then Word documents, then Excel sheets.
// The files get "STALE" badges, and a confused bot wanders between them.

"Complex systems have a tendency to slip away from our grasp"

"Once they outgrow what one can fit in their head, it all just... melts away"

"We tried constraining the growth, the unending spreading of complexity in various ways"

"Some keep it all in wikis, second brains"

"Others create huge hierarchies of Word documents, Alexandrian libraries of information"

"Hell, I've even seen a guy trying to track all of it in an Excel sheet"

"Unfortunately, those approaches simply don't work, no matter how hard you try."

"It's the innate nature of those text-based knowledge bases. They can't keep up with complex and constantly changing systems."

"Small local changes never propagate upwards, they're never checked"

"..and after the outdated documentation outgrows the real state of things, you can't make architecture refactors, as you no longer know what's going on"

">Just throw an LLM at it"

"Okay, but how will it know what's the ground truth about the system?"

"Better solutions exist!"

// The "click together" part is colored, slightly too high and a bit rotated.
// It clicks into place with the rest of the text, with a satisfying clicky animation"
"Rhizome will make it all click together"


### Overview

// Text/commentary appears at the top of the screen, model system animation will take the bottom half.
// Model visualisations shall be **actual models from Rhizome app**, with a gentle grid behind them, also from Rhizome app

"Let's take a step back, think of a system as a **verifiable model** instead of a collection of written documents"

// System model animation starts. An unstructured, cramped cloud of the drone's
// components floats in the bottom half of the screen: small boxes with their
// icon alone, joined by thin lines. They drift slowly around each other, like a
// fish school or an animation of a large graph

"Sure, it's hard to **see a system model**, it's kinda abstract..."

// Nodes in the system model shake gently once when "abstract" appears, as if they agree with it

"A system model is a **formal description** of a system: its components and connections between them"

// Checkboxes pop onto the top-left corners of the boxes, one by one from left to
// right, indicating that they undergo a verification process

"From that model, you can **derive** views of the system"

// System model smoothly transitions to the `drone.hcl` view from the Drone examples:
// the boxes grow and take their colors, the connections are routed, names come last.

"You can look into the system from multiple angles and levels of detail"

// System model smoothly transitions to the `flight-controller.hcl` view from the Drone examples.

"And when you change something inside the model, you can **verify** whether the rest of the model still holds up together"

// Two connections of the flight controller disappear. Verification pops checkboxes
// again, warnings on the components left loose, and the app's Diagnostics panel
// lists what the compiler says about them.

"The defining characteristic of Rhizome is that changes can come top-down, from high-level architecture reworks..."

// System model morphs into the `mission.hcl` drone example

"..and also bottom-up, from low-level refinement and decomposition"

// System model morphs into `drone.hcl`, then `power-paths.hcl`

"Let's talk specifics!"

// Pull back from power-paths.hcl to reveal the Modeling workspace around
// the same diagram. Keep the window in place as the next caption arrives.

### Application

// Note for all application screenshots/videos to demo: 
// They shall fade in using a gentle fade-in, with a 3D slow spin animation (in the vertical axis).
// There shall be a minimal shadow below each screenshot/video, as if it's levitating above a solid white surface.

// When described in screenplay, annotated arrows with labels shall appear, spinning in the same reference frame as the screenshots.

"This is Rhizome’s **modeling interface**."

// Hold the View inspector through the callouts, then switch to drone.hcl and mission.hcl.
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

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

"Let's take a step back, think of a system as a **verifiable model** instead of a connection of written documents"

// System model animation starts. An unstructured cloud of ~10 interconnected
// system nodes/connections is free-floating in the bottom half of the screen,
// Using the same look as a typical Rhizome diagram, see `homelab.hcl` for a good
// example of colors, arrows, etc. Nodes and connection float freely around each
// other, like a fish school or an animation of a large graph

"Sure, it's hard to **see a system model**, it's kinda abstract..."

// Nodes in the system model shake gently once when "abstract" appears, as if they agree with it

"A system model is a **formal description** of a system: its components and connections between them"

// As 'formal description' appears, nodes light up in green one-by-one, indicating that they undergo a verification process

"From that model, you can **derive** views of the system"

// System model smoothly transitions to the `drone.hcl` view from the Drone examples.

"You can look into the system from multiple angles and levels of detail"

// System model smoothly transitions to the `flight-controller.hcl` view from the Drone examples.

"And when you change something inside the model, you can **verify** whether the rest of the model still holds up together"

// Think about a cool animation which would raise a yellow alert box in the model during verification animation.

"The defining characteristic of Rhizome is that changes can come top-down, from high-level architecture reworks..."

// System model morphs into the `mission.hcl` drone example

"..and also bottom-up, from low-level refinement and decomposition"

// System model morphs into `drone.hcl`, then `power-paths.hcl`

"Let's talk specifics!"

STOP HERE, rest of the script not ready.

### Application

// Note for all application screenshots/videos to demo: 
// They shall fade in using a gentle fade-in, with a 3D slow spin animation (in the vertical axis).
// There shall be a minimal shadow below each screenshot/video, as if it's levitating above a solid white surface.

// When described in screenplay, annotated arrows with labels shall appear, spinning in the same reference frame as the screenshots.

"While the core system model is **code-based** - formalized, verifiable..."

// HCL lines scroll in a minimalist window below the text

"You can interact with it using a modeling interface!"

// Modeling interface video fades in
// Arrow from the left, pointing left panel "views & components browser ->"
// Arrow from the right, pointing on right panel "<- component inspector"
// Arrow from the bottom, pointing at the diagram canvas "system model"

// Modeling interface performs a transition from one system model to another, then fades out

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

"- Multiplayer - teamwork, with changes shared live"

// Couple small silhouette/user icons appear around the text"

"- AI integration - write and check the model for you"

// Bot icons appears right from text, monospace text with "/mcp make a model from this system spec: @attachment.pdf" appears below, typewriter style

"- Extensibility - JavaScript-based automation and validation"

// A couple of file icons with "JS" on them slide in, then rotating cogwheel icons appear on them, turning into green checkmarks, symbolising automation processes running

"- And we have Dark Mode"

// Sun icon appears on the right, turns into a moon icon with a "fade-out-and-spin" animation. At the same time, all colors swap for a dark theme - text, background, icons, whatever's there

### Ending

// Basically replay the animation for the `rhizome-remotion-social-satellite-light.jpg`, just without the satellite background. Show the logo appearing animation on the left. On the right, display "One model. Every engineering perspective" (two lines). Fade to black.

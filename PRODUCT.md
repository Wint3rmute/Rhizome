# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary: architects and tech leads** who own a system model. They sketch a
high-level structure first, then drive it toward a full decomposition over
months, and use the model to explain interfaces to other teams instead of
re-explaining them in every meeting. When design trade-offs conflict, their
day-to-day work in the editor wins.

Secondary audiences (named in the book, `book/src/intro.md`): engineers of any
discipline (hardware, embedded, software) who explore the model as a knowledge
base and contribute details from their side; product owners who record
high-level, non-technical assumptions in the same model; programmers who treat
it as a linter/compiler for system design. LLM agents also edit models through
the text format and the MCP server.

## Product Purpose

Rhizome is a code-first Model-Based Systems Engineering (MBSE) and software
architecture modeler. Systems, components, ports, protocols, connections and
messages are written in HCL (`.hcl`, Terraform syntax) or drawn in the web
editor; both are the same model and translate deterministically into each
other. Diagrams are projections (views) of one model, so the compiler can
guarantee every diagram is consistent with every other.

Success: a team's single system model is the place where anyone can quickly
find the part of a complex, multidisciplinary system that matters to the issue
at hand, and the model keeps getting more complete instead of rotting like a
design document.

## Positioning

- **Diagrams that compile.** Unlike Draw.io/Excalidraw, a component drawn twice
  must have the same connections, parent and interface everywhere; Rhizome
  rejects inconsistent diagrams.
- **Gradual compilation.** Unlike heavyweight MBSE tools (SysML suites), the
  model may stay incomplete and high-level; strictness is tunable, and a
  completion score (`rhizome score`) tracks progress from business-level sketch
  to byte-level interface definition.
- **Code-first and reviewable.** Plain text that is version-controlled, diffed
  and reviewed with or without the GUI; text and visual editing are
  interchangeable.
- **Bottom-up, not ivory tower.** The name references the philosophical
  rhizome: engineers at any level contribute to the model; constraints emerge
  from many sides rather than flowing down from an architect.

## Operating Context

- Projects are a directory: `system.hcl` (the whole model), `views/*.hcl`
  (filtered perspectives), `docs/*.md` (per-component documentation).
- Used from the CLI (`rhizome check | score | build | fmt | watch | web`), an
  LSP, an MCP server, and the SvelteKit web app served by `rhizome web`.
- Web app areas per project: Overview, Modeling (diagram editor), Code (Monaco
  HCL editor), Explore, Inventory, Embed; plus a projects page, landing page,
  example picker, command palette (Ctrl/⌘K), onboarding tour, diagnostics
  status bar, and settings.
- Typical sessions: long, focused desktop work on large models; reviewing
  models in stakeholder meetings via views; reading the Rhizome book.
- Users work in pull requests and code review; the HCL file is the source of
  truth.

## Capabilities and Constraints

- Compiler diagnostics: codes `E…` (blocking) and `W…` (non-blocking) with
  file, optional line and message; warning levels are configurable.
- Frontend is a pure SPA: all model logic lives in `rhizome-core` (Rust,
  compiled to WASM); the frontend owns only I/O and presentation.
- Stack: Svelte 5 + SvelteKit, TypeScript, Vite, Tailwind with DaisyUI
  (DaisyUI components preferred over raw utilities), custom SVG diagram
  renderer. Light, dark and opt-in Netrunner themes. Lucide icons (model
  `icon` takes Lucide names); the model `color` attribute is a closed set of
  seven names enforced by the compiler (E023).
- Primary output is a 2D diagram. Non-goals: simulation, fancy animated
  visualisations of the model.
- Status: open source (EUPL-1.2), early / pre-1.0. Distributed via the CLI for
  self-hosting, with a public demo instance (fly.io).
- Quality gates: Storybook stories with visual regression tests, Playwright
  e2e tests.

## Brand Commitments

- **Binding visual authority: the Rhizome 0.17.0 design system**
  (https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga). It defines the look as an
  "engineering instrument": greyscale chrome with hairline structure, one
  `accent` signal per view, status as solid blocks, square corners, Inter for
  language and JetBrains Mono for uppercase labels and buttons, CAD-style
  diagrams where model colour is only ever a 1px line, Lucide line icons, light
  and dark as equals plus an opt-in Netrunner theme. All design work follows it;
  its tokens, components and rules are not restated here.
- **Rollout status:** 0.17.0 is largely implemented on `main` (unreleased):
  `web/src/app.css` carries the light, dark and Netrunner themes mapped onto
  daisyUI, icons are Lucide, and the compiler enforces the seven model colours
  (E023). The design system's own "not yet implemented" note is out of date.
  Where `app.css` deliberately differs from the artifact (e.g. `line-strong`
  was raised for contrast), the code is the current truth; flag other drift
  instead of silently picking a side.
- Name "Rhizome": portmanteau of "rizz" and the philosophical rhizome
  (connections between any elements, no fixed entry point).
- Logo: the molecule mark (six dots joined by bars, branching from a hub with
  no dot), single-colour in `ink`; from 0.17.0 the wordmark is Inter Display
  Bold. Mark, lockup, favicons, intro and social-preview videos are generated
  from `logo/src/`; brandbook published at
  https://wint3rmute.github.io/Rhizome/brandbook/ (sources in `logo/`).
  Generated assets are never hand-edited.
- **UI voice** (from the design system): plain, direct sentence case; no
  exclamation marks, no emoji. Name things by what the user sees in the model
  (component, interface, system, connection, protocol). Diagnostic rows read
  location, code, message (the app changed this from the design system's
  code, message, location). Numbers are terse and tabular ("Score 84%", "3 errors · 2
  warnings"). Mono labels are nouns or states, never instructions.
- **Book voice:** first-person, candid, engineer-to-engineer; plain language, a
  little irreverent ("ramblings of the author ahead!"). This is for the book,
  not the app's UI copy.

## Evidence on Hand

- Example projects in `examples/`: apollo-11, drone, social-media,
  software-house, weather-service, web-app.
- The Rhizome book (`book/src/`), specification (`SPEC.md`, `SPEC/`).
- Brand renders in `logo/renders/` (social preview, intro video, construction
  drawing) and drone screenshots in `logo/remotion/public/`.
- No testimonials, customer logos, adoption numbers or benchmarks exist. Do not
  invent them.

## Product Principles

1. **The model is the truth; diagrams are views of it.** Never let the UI
   suggest a drawing can diverge from the model.
2. **Incomplete is a valid state.** Gaps and warnings are progress markers, not
   failures; the UI should make "what's left" visible without punishing it.
3. **Text and GUI are equals.** Anything done visually must serialize cleanly
   to readable HCL, and vice versa.
4. **Find the relevant part fast.** Navigation, search and views exist so a
   reader reaches the right slice of a complex system in seconds.
5. **Built for long expert sessions.** Precision, keyboard reach and density
   for the architect who lives in the tool, while staying approachable for an
   engineer or PO dropping in.

## Accessibility & Inclusion

No formal standard committed (undecided). Best effort; existing work already
provides keyboard shortcuts, a command palette and light/dark themes. The
design system sets its own floor: text at 4.5:1 in every theme (3:1 for large
text, control borders, focus rings, icons), states told apart by lightness and
not hue alone, and nothing moving under reduced motion.

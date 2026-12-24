---
name: Rhizome
description: An engineering instrument for code-first systems models
colors:
  bg: "#f7f7f7"
  surface: "#fcfcfc"
  sunken: "#efefef"
  line: "#e3e3e3"
  line-strong: "#8f8f8f"
  grid-line: "#d4d4d4"
  ink: "#0d0d0d"
  muted: "#5c5c5c"
  inverse: "#0d0d0d"
  inverse-ink: "#f7f7f7"
  accent: "#0a5cff"
  accent-fill: "#0a5cff"
  on-accent: "#ffffff"
  accent-tint: "#e9effc"
  success: "#0f7a3d"
  success-tint: "#ddf5e6"
  warning: "#8a5300"
  warning-tint: "#fbefd5"
  error: "#b42318"
  error-tint: "#fbe3e0"
  success-solid: "#00b86b"
  warning-solid: "#f5b02e"
  error-solid: "#ff5a4f"
  on-status: "#0a0a0a"
  model-blue: "#2769c6"
  model-teal: "#007b87"
  model-green: "#007b2a"
  model-amber: "#965000"
  model-red: "#b63b35"
  model-violet: "#7b50b9"
  model-magenta: "#a83c81"
  syntax-string: "#1d6b62"
  syntax-number: "#6a4fa3"
typography:
  display:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "44px"
    fontWeight: 600
    lineHeight: "52px"
    letterSpacing: "-0.025em"
  title-lg:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: "36px"
    letterSpacing: "-0.018em"
  title:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "28px"
    letterSpacing: "-0.01em"
  title-sm:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: "22px"
    letterSpacing: "-0.005em"
  body-lg:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: "28px"
  body:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
    fontFeature: "'cv11', 'ss03'"
  body-sm:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
  button:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: "16px"
  label:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: "16px"
    letterSpacing: "0"
  label-sm:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: "14px"
    letterSpacing: "0"
  code:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "20px"
  code-sm:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
rounded:
  none: "0"
  sm: "2px"
  full: "9999px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-6: "24px"
  space-8: "32px"
  space-12: "48px"
  space-16: "64px"
components:
  button:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.inverse}"
    textColor: "{colors.inverse-ink}"
  button-primary:
    backgroundColor: "{colors.accent-fill}"
    textColor: "{colors.on-accent}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "36px"
  button-danger:
    backgroundColor: "{colors.error-solid}"
    textColor: "{colors.on-status}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "36px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "{colors.sunken}"
  tag:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0 8px"
    height: "24px"
  status-success:
    backgroundColor: "{colors.success-solid}"
    textColor: "{colors.on-status}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    height: "28px"
  status-warning:
    backgroundColor: "{colors.warning-solid}"
    textColor: "{colors.on-status}"
    rounded: "{rounded.none}"
    height: "28px"
  status-error:
    backgroundColor: "{colors.error-solid}"
    textColor: "{colors.on-status}"
    rounded: "{rounded.none}"
    height: "28px"
  input:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "24px"
  tooltip:
    backgroundColor: "{colors.inverse}"
    textColor: "{colors.inverse-ink}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.none}"
    padding: "4px 8px"
  navbar:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    typography: "{typography.body}"
    height: "36px"
  kbd:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
---

# Design System: Rhizome

This file records the shipped 0.17.0 design system. Its canonical source is
the published design system,
[Rhizome 0.17.0](https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga), and its
implementation is `web/src/app.css`. The two are kept in sync. Where they
disagree, `app.css` is what ships: fix the artifact and this file to match it,
or change the code on purpose.

The frontmatter lists the **light** theme's values. Every colour has a
separately tuned dark and Netrunner value in `app.css` (and in
`.impeccable/design.json` under `colorMeta.<token>.themes`). Always use the
CSS custom property (`var(--ink)`, Tailwind `text-muted`, daisyUI
`bg-base-100`), never a literal hex.

## Overview

**Creative North Star: "The Engineering Instrument"**

Rhizome looks like a precision tool on an engineer's desk, not a marketing
product. The chrome is greyscale and hairline-built. The user's model supplies
the colour, and colour otherwise only reports state. If a screen looks
colourful before a model is loaded, something is wrong. Information is dense
but calm: 14px body text, 28–36px controls, generous gutters between cards.

Inter is the default for titles, sentences, inputs, buttons and workspace
chrome (pane headers, trees, canvas toolbars). JetBrains Mono marks tags,
status blocks, table headers and model identifiers.
Buttons and status are deliberately brutalist blocks: the loudest things on a
quiet page, so the action and the verdict are found at a glance. Diagrams are
drawn like parts in a CAD tool.

Light and dark are equals: each is tuned separately and neither is derived from
the other. The app follows the browser unless the user pins a theme. A third,
opt-in theme, **Netrunner**, puts the same components on black machine
housing with acid lime and electric ultramarine. It is never chosen
automatically.

**Key Characteristics:**
- Greyscale chrome (`bg`, `surface`, `sunken`, `line`, `ink`, `muted`), with colour reserved for the model and for state.
- One `accent` signal per view.
- Structure from 1px hairlines and the `surface`/`bg` step, never from shadows.
- Square corners everywhere.
- Inter for language and actions, JetBrains Mono for labels.
- Solid status blocks with near-black text.
- CAD-style diagrams: model colour is only ever a 1px line.
- Quick, functional motion that stops entirely under reduced motion.

## Colors

A neutral greyscale instrument with one signal blue and three status colours.
A separate seven-colour palette belongs to the user's model.

### Primary
- **Signal Blue** (`accent`; dark `#6aa1ff`, Netrunner acid lime `#c6ff00`): lines and text that mark the single most important thing in a view: focus rings, the selected canvas path, active links, the live dot.
- **Signal Blue Fill** (`accent-fill` with `on-accent` text; dark `#2563eb` so white text holds 5.2:1): the primary button, one per view.
- **Selection Wash** (`accent-tint`): the selected row or tree item background.

### Neutral
- **Drafting Ground** (`bg`): the page ground and the diagram canvas.
- **Panel White** (`surface`): cards, panels, the navbar, modals, toasts.
- **Recessed Grey** (`sunken`): inputs, code, group rows, ghost and nav hover, the current navbar page.
- **Hairline** (`line`): every border and divider; structure only, never meaning.
- **Strong Hairline** (`line-strong`, about 3:1 against the ground in every theme): control outlines, uncoloured component outlines, connections, hover borders.
- **Grid Line** (`grid-line`): the diagram grid only, tuned separately so the grid can be strengthened without moving every hairline.
- **Ink** (`ink`, 18:1 light / 17:1 dark): text and icons.
- **Muted Ink** (`muted`, at least 5.8:1 everywhere): secondary text. Always the token, never `ink` at reduced opacity.
- **Inverse** (`inverse` / `inverse-ink`): the open accordion bar, tooltips, menu and palette highlights, button hover.

### Status
- **Status blocks** (`success-solid`, `warning-solid`, `error-solid`, the same in light and dark) always carry near-black `on-status` text (7.6:1, 10.5:1, 6.4:1). White text would fail on them.
- **Quiet status** (`success`, `warning`, `error` text on their `-tint`): dense result matrices, soft alerts, and E/W code colours in diagnostics. `error` is for `E…` diagnostics, failed runs and destructive confirmation; `warning` for `W…` and stale output; `success` for passed and built.
- Neutral states (NOT BUILT, SKIPPED) are an ink outline with ink text, not a fourth colour.
- On the canvas, `warning-solid` also marks the connections that realize the selected one. It reports no warning there.

### Model palette
- **Seven named strokes** (`blue`, `teal`, `green`, `amber`, `red`, `violet`, `magenta`, exposed to Tailwind as `model-*`): the colours a user writes as `color = "amber"` in HCL. They appear only on the diagram and in model-derived views (inventory swatches, legends). Lightness is even within each theme, and every stroke is at least 4.7:1 on `bg` in light and 8.6:1 in dark.
- Any other `color` value draws the component uncoloured and raises warning W024. The value is kept in the model as written.

### Code
- **Syntax literals** (`syntax-string`, `syntax-number`): the only colours in the near-monochrome HCL editor theme, which has an `accent` cursor.

### Named Rules
**The Greyscale Chrome Rule.** The interface itself is greyscale. Colour on screen comes from the user's model or reports a state.

**The One Signal Rule.** `accent` marks one thing per view: the primary action, the focused control, the selected path, what is live. It is never decoration and never a heading colour.

**The Separate Palettes Rule.** A component coloured `red` is not "in error". A failed check is an `error` status block, not a red component. Model colours and status colours never stand in for each other.

**The Black-on-Status Rule.** Solid status fills always carry `on-status` near-black text, in every theme.

## Typography

**Display / Body Font:** Inter Variable (100–900 with italic; fallback `ui-sans-serif, system-ui`), feature settings `cv11`, `ss03`
**Label / Mono Font:** JetBrains Mono Variable (fallback `ui-monospace, SFMono-Regular, Menlo, Consolas`)
**Netrunner wordmark only:** Archivo Variable (`--font-wordmark`) for the wide, heavy landing title and navbar brand

**Character:** a quiet, precise humanist sans for everything that reads as language, paired with a mono that names things, like annotation on a drawing. All faces are OFL and self-hosted through `@fontsource`. The app makes no third-party font requests and works offline.

### Hierarchy
- **Display** (600, 44/52, −0.025em): the landing hero and empty-state headlines only.
- **Title Large** (600, 28/36, −0.018em): page titles.
- **Title** (600, 20/28, −0.01em): card, modal and accordion titles.
- **Title Small** (600, 15/22): panel and section headings inside the app.
- **Body Large** (400, 17/28): card descriptions and landing copy, set in `muted`.
- **Body** (400, 14/20): the UI default: menus, inputs, table cells, tree rows, navbar links.
- **Body Small** (400, 12/16): hints, timestamps, tooltips.
- **Button** (Inter 500, 13/16): default action labels.
- **Label** (Mono 500, 12/16): eyebrows, tags, status blocks, table headers.
- **Label Small** (Mono 500, 11/14): canvas meta lines and small counts.
- **Code** (Mono 13/20): the editor, logs, inline code at 0.875em.
- **Code Small** (Mono 12/16): diagnostic codes, `file:line`, identifiers.

### Named Rules
**The Two Voices Rule.** Use Inter for actions and mono for labels. Mono labels are nouns or states ("Live", "System", "Not built"), never sentences. Outside the Netrunner titles, nothing in the interface is set in capitals, and mono labels are not tracked.

**The Identifier Rule.** Identifiers from the model (`flight-controller`, `main.hcl:14`, protocol and tag names) are mono in their original case, in their original case wherever they appear.

**The Sentence Case Rule.** Everything is sentence case, Inter and mono alike ("Create project"). The one exception is the Netrunner theme's titles. Counts, scores and timestamps use tabular figures.

## Layout

- **Spacing:** a 4px base. The common steps are `space-3` (12, row padding), `space-4` (16, panel padding), `space-6` (24, card gaps, modal padding and the canvas grid pitch) and `space-8` (32, roomy card padding).
- **Control heights:** 28px (`sm`: toolbars, inspector, table rows), 36px (default), 44px (`lg`: landing and modal primary). The navbar and the diagnostics strip are 36px each.
- **App shell:** a 36px navbar at the top and a 36px diagnostics strip at the bottom, both on `chrome` with a hairline edge. In between, a workspace of resizable panes with 1px splitters that turn `accent` while dragged. Toasts stack at the top right, below the navbar.
- **Full-height cells:** navbar links, navbar buttons, diagnostics status blocks and canvas toolbar buttons fill their strip from edge to edge, with no inset or gap. Hover and the current item flood the whole cell.
- **Grid texture:** the diagram canvases (Modeling, Inventory, Explore) sit on a two-level grid: a minor line every 24px at 45% of `grid-line`, a major `grid-line` every 96px, and 11px plus-marks at the major crossings in every theme. Corner ticks (`line-strong`, 10px arms) frame systems, empty states and hero objects. Never put the grid behind text-heavy UI.
- **Density:** desktop-first and dense. Trees use compact 20px rows with 12px indent guides.

## Elevation & Depth

Flat by default. Depth comes from the `surface` step over `bg` plus a 1px `line` border, never from a shadow. `--depth: 0` and `--noise: 0` are set for daisyUI.

### Shadow Vocabulary
- **Overlay** (`--shadow-overlay`; light `0 16px 40px -12px rgba(0,0,0,0.18), 0 0 0 1px rgba(0,0,0,0.04)`, Netrunner a hard `6px 6px 0 0` block): only for things that float, namely the command palette, menus, modals, toasts and tooltips.
- **Focus** (`--focus-ring`, a 2px ground gap then a 2px `accent` ring): every focus state. Buttons and links use the equivalent `2px solid var(--accent)` outline at a 2px offset.
- **Scrim** (`--scrim`, `rgba(0,0,0,0.45)`): behind modals and the palette.

### Named Rules
**The Hairline Rule.** Regions are separated by 1px hairlines and the surface/ground step. A shadow on anything that does not float is a bug.

## Shapes

Square by default. Every container, control, label, tag, status block, checkbox, tooltip and canvas part has 0 radius (daisyUI's `--radius-box`, `--radius-field` and `--radius-selector` are all 0). Only tiny marks soften: `kbd` keys and inline code get 2px. True dots (the live indicator) are round. Borders come in three weights: the 1px hairline, the 1.5px `border-strong` outline of default buttons, and the 2px `border-emphasis` used by Netrunner controls.

### Named Rules
**The Square Rule.** If it isn't a kbd key, inline code, or a dot, it has square corners.

## Components

### Buttons
Brutalist blocks that you find at a glance.
- **Shape:** square (0), 36px tall, 16px inline padding, Inter label at 13px/500, with an optional Lucide icon (stroke 2.5) before it.
- **Default:** transparent with a 1.5px `ink` outline and `ink` text, for secondary actions (Cancel, Duplicate).
- **Primary:** an `accent-fill` block with `on-accent` text, one per view (Create project).
- **Inverse:** an `inverse` block, for strong neutral emphasis where a second primary would be wrong. It hovers to `accent-fill`.
- **Danger:** an `error-solid` block with near-black text, only to confirm a destruction and always naming the object (Delete drone).
- **Danger outline:** an `error` outline and `error` text, for the button that opens a destructive confirmation (Delete connection, Delete component). It hovers to the `error-solid` block.
- **Ghost:** no outline, for dense toolbars. It hovers to `sunken`.
- **Hover / Press / Focus:** every solid or outlined button floods to the `electric` role on hover (the `inverse` ink block in light and dark, ultramarine in Netrunner) over 100ms. Press nudges it 1px down and right (off under reduced motion). Focus is a 2px `accent` outline at a 2px offset. Disabled is 40% opacity.
- **Toolbar exception:** inside a `.toolbar` (the floating bars over a diagram), buttons are full-height cells set in Inter 13px/500 at their written case, with subtle `kbd-xs` shortcut chips.

### Status blocks and tags
- **Status:** a solid square block (28px; 24px in tables and the diagnostics bar) in `*-solid` with `on-status` text, a mono word and a 2.5-stroke icon: Passed, Generated, Failed. Neutral states are ink-outlined. A word plus an icon, so status never depends on colour alone. The quiet tinted form is only for dense matrices.
- **Status text:** in a side panel, the same icon and word in Inter 12px in the status ink, with no block ("Complete"). In a list row the icon stands alone, and the row's details give the word.
- **Tag:** a square, 24px mono label on `surface` with a `line-strong` hairline and an optional icon. Used for eyebrows, categories and the live indicator. Tags holding model values keep their case.

### Accordion lists
Rows that hold more than they show: history entries, the realizations of a connection (`AccordionItem`).
- **List:** a 1px `line` frame with a hairline between the rows.
- **Row:** an icon, a summary of one or two lines and an arrow that flips when the row opens. It hovers to `sunken`. Long names wrap instead of being cut off.
- **Open:** one row at a time. The details line up with the summary's text, and the row's actions come last.
- **Sizes:** `md` on pages, `sm` in side panels (12px text, 14px icons).

### Cards / Containers
- **Corner Style:** square (0).
- **Background:** `surface` on `bg`.
- **Shadow Strategy:** none (see Elevation). Modals add `shadow-overlay` because they float.
- **Border:** a 1px `line`, turning `line-strong` on hover when the card is a link.
- **Internal Padding:** 24px (modals); card content follows media on a grid, then a `title` and a `body-lg` description in `muted`.

### Inputs / Fields
- **Style:** square, 36px (28px small), on `sunken` with a 1px `line-strong` border and `ink` text. The placeholder is `muted`. Identifiers are set in mono.
- **Focus:** the border turns `accent` and gains `focus-ring`.
- **Error / Disabled:** `error` border with an inline message below, with `aria-invalid`. Toggles, checkboxes and segmented controls are square too.

### Navigation
- **Navbar:** a 36px `chrome` strip with a hairline bottom edge (`chrome-edge`; a 2px acid-lime rule in Netrunner). It holds the masked molecule mark in `ink` and "Rhizome" in Inter 600, then the workspace links as full-height cells: Inter 14px in `muted`, turning `ink` on `sunken` on hover. The current page is `ink` on `sunken` at weight 500. There is no accent in the navbar. Search shows its shortcut as a `kbd`; search and settings are full-height square cells divided by hairlines.
- **Tabs, menus, command palette:** the highlighted row is an `inverse` bar. Menu items are 28px with an icon and shortcut, and destructive items come last in `error`. The palette (Ctrl/⌘K) has a mono input and grouped rows with `kbd` shortcuts.

### Diagram parts (signature component)
Diagrams are drawn like CAD parts.
- **Component:** a square box on `bg` with a 1px outline: `line-strong` by default, or its model colour. A 44px icon cell holds a 16px Lucide icon at stroke 1.5. The name is mono 13px in its original case, followed by a mono `muted` meta line. Nothing is filled or tinted, and the name stays `ink`.
- **Ports:** 7px square pins on the outline, `bg` fill, `line-strong` stroke.
- **Connections:** orthogonal 1px dashed (4/4) `line-strong` lines, labelled with square mono labels in the model's own case.
- **Selection:** the only accent on the canvas. The part keeps its outline colour and gains two nested frames (`line-strong` at 4px, `accent-tint` at 9px) that scale and fade in over 160ms, plus `accent` square handles. Its connections turn solid `accent` at 1.5px.
- **Realization:** while a connection is selected, the ones that realize it, on every layer below, stay dashed but go to 1.5px, and their line and label frame pulse in `warning-solid`. The pulse goes halfway to `line-strong` instead of fading out, because yellow is faint on the light ground. Colour and weight take 1s to fade in, so the eye sees the selected connection change first and the ones below follow from it.
- **Systems:** hairline frames with 10px `line-strong` corner ticks and the name cut into the top edge as a mono label.

### Diagnostics strip
A 36px `chrome` strip with a `line` top edge. Collapsed, it shows flush full-height status blocks with counts, then the score in mono tabular figures, then a strictness segmented control. Expanded rows read severity glyph, location (`main.hcl:14`, muted mono, linking to the Code page), the code (`E…` in `error`, `W…` in `warning`), then the message in `ink`.

### Toasts
340px, on `surface`, with a `line-strong` border, square corners and `shadow-overlay`. The level is a solid square block on the left (info is ink-outlined), then a one-line message in Inter. At most one ghost action, and a dismiss button. Info and success leave after 5s; warnings and errors stay until dismissed. At most 3 show at once, stacked at the top right below the navbar.

### Icons
Lucide line icons only, in `currentColor` with round caps, never filled and never two-tone. Stroke is 2 for 16px UI icons, 2.5 in buttons, status and toasts, and 1.5 on canvas components and 24px empty-state icons. Sizes: 16px in controls and rows, 12–14px in labels, 24px only in empty states. An icon-only button needs `aria-label` and `title`. An unknown model icon renders `package`.

### Motion
Durations are 100ms for hover, press and colour changes, 150ms for menus, popovers, toasts and the palette (a fade plus a 4px rise), and 200ms at most for panels. The realization on the canvas takes 1s to fade in, on purpose. Easing is `ease-out` in and `ease-in` out, with no bounce, spring or parallax. Under reduced motion nothing moves: overlays only fade, and spinners, indeterminate bars, the press nudge and the realization pulse hold still.

### Netrunner theme
An opt-in third theme (`data-theme="netrunner"`), scoped so light and dark are untouched:
- **Colours:** a black ground with off-white ink. **Acid lime** (`#c6ff00`, black text) is the primary, the current page, the active step and the accent line. **Electric ultramarine** (`#2222ff`, white text) floods highlighted rows, the open accordion and button hover.
- **Type:** titles are uppercase and heavy in Inter in this theme only; only the landing title and navbar brand keep wide Archivo.
- **Shape:** controls take 2px ink outlines, overlays a hard 6px offset shadow, and framed things (cards, modals, the palette) get 6px registration squares in their corners.
- **Motifs:** at most two per view. The landing title is the display word on an electric field, empty states carry checker markers, and the delete-connection modal has a hazard band.

## Do's and Don'ts

### Do:
- **Do** read every colour from its token (`var(--muted)`, `text-muted`, `bg-base-100`), so all three themes stay correct.
- **Do** restyle shared controls once in `app.css` (the `rhizome` layer over daisyUI) rather than with utilities at each call site, and prefer daisyUI components over raw Tailwind.
- **Do** keep text at 4.5:1 on its ground in every theme (3:1 at 24px and above, and for control borders, focus rings and icons). Tell states apart by lightness and by a word or icon, not by hue alone.
- **Do** set model identifiers in mono in their original case.
- **Do** give every icon-only control an `aria-label` and a `title`.

### Don't:
- **Don't** use more than one `accent` thing per view, and never use accent on headings or as decoration.
- **Don't** put shadows on anything that does not float, or round any corner other than a kbd key, inline code or a dot.
- **Don't** fill or tint diagram parts, or colour their names: model colour is only ever the 1px outline and the icon.
- **Don't** use a model colour to mean an error or a status colour to mean a model property.
- **Don't** put white text on a status block, or set sentences in mono.
- **Don't** use daisyUI's `secondary` or `accent` colour slots: they map to `ink` on purpose, so they add no colour.
- **Don't** use exclamation marks or emoji in UI copy, or gradients, glows, bounce or parallax in the UI.

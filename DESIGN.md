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
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: "16px"
  label-sm:
    fontFamily: "Inter Variable, Inter, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: "14px"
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
    padding: "0 16px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.inverse}"
    textColor: "{colors.inverse-ink}"
  button-primary:
    backgroundColor: "{colors.accent-fill}"
    textColor: "{colors.on-accent}"
    typography: "{typography.button}"
    padding: "0 16px"
    height: "36px"
  button-danger:
    backgroundColor: "{colors.error-solid}"
    textColor: "{colors.on-status}"
    typography: "{typography.button}"
    padding: "0 16px"
    height: "36px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    padding: "0 16px"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "{colors.sunken}"
  tag:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    padding: "0 8px"
    height: "24px"
  status-success:
    backgroundColor: "{colors.success-solid}"
    textColor: "{colors.on-status}"
    typography: "{typography.label}"
    height: "28px"
  status-warning:
    backgroundColor: "{colors.warning-solid}"
    textColor: "{colors.on-status}"
    height: "28px"
  status-error:
    backgroundColor: "{colors.error-solid}"
    textColor: "{colors.on-status}"
    height: "28px"
  input:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "0 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    padding: "24px"
  tooltip:
    backgroundColor: "{colors.inverse}"
    textColor: "{colors.inverse-ink}"
    typography: "{typography.body-sm}"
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

This file records the shipped design system, published as
[Rhizome](https://claude.ai/artifact/TAYHihFgbF97WM5BeSaLga) and
implemented in `web/src/app.css`, with the theme colours in
`design/tokens.json`. Where they disagree, `app.css` and `tokens.json` are what
ships: correct the other two, or change the code on purpose.

The frontmatter holds the exact token values, with the **light** theme's
colours. Dark and Netrunner values are in `design/tokens.json` and in
`.impeccable/design.json` (`colorMeta.<token>.themes`).

The named rules apply to every surface. A component entry lists only what is
specific to it; the rest follows the rules. Extend a rule before adding an
exception.

## Overview

**Creative North Star: "The Engineering Instrument"**

Rhizome looks like a precision tool on an engineer's desk, not a marketing
product: greyscale, hairline-built, dense but calm. Buttons and status
are brutalist blocks, so the action and the verdict are found at a glance.
Diagrams look like CAD drawings.

Light and dark are equals, each tuned separately, and the app follows the
browser unless the user pins a theme. **Netrunner** is a third, opt-in theme.

## Colors

### Signal
- **Accent** (`accent`): lines and text that mark the signal.
- **Accent fill** (`accent-fill` with `on-accent` text): the primary button, and toggles and checkboxes that are on.
- **Selection wash** (`accent-tint`): selected rows.

### Neutral
- **Ground** (`bg`): the page and the diagram canvas.
- **Surface** (`surface`): cards, panels, modals, toasts. `chrome` is its counterpart for the navbar and the diagnostics strip.
- **Sunken** (`sunken`): inputs (with a `muted` placeholder), code, group rows and quiet hover.
- **Line** (`line`): borders and dividers; structure only, never meaning.
- **Strong line** (`line-strong`, about 3:1 on the ground in every theme): control outlines, uncoloured components, connections.
- **Grid line** (`grid-line`): the diagram grid only.
- **Ink** (`ink`) for text and icons, **muted** (`muted`) for secondary text, never `ink` at reduced opacity.
- **Inverse** (`inverse` / `inverse-ink`): tooltips and inverse buttons.
- **Electric** (`electric` / `on-electric`): the flood on hovered buttons and highlighted options. Same as `inverse` in light and dark.

### Status
- **Solid** (`success-solid`, `warning-solid`, `error-solid`): status blocks.
- **Quiet** (`success`, `warning`, `error`, on their `-tint` or on their own): dense matrices, alerts, diagnostic codes.
- **Meaning:** `error` is for `E…` diagnostics, failed runs and destruction; `warning` for `W…` and stale output; `success` for passed and built. Neutral states (Not built, Skipped) are an ink outline, not a fourth colour.

### Model palette
`blue`, `teal`, `green`, `amber`, `red`, `violet` and `magenta` (Tailwind `model-*`), written as `color = "amber"` in HCL. They appear only on diagrams and in views derived from the model. Any other value draws the component uncoloured and raises W024.

### Code
The HCL editor uses only `syntax-string`, `syntax-number` and an `accent` cursor.

**The Greyscale Chrome Rule.** The interface itself is greyscale: a screen that looks colourful before a model is loaded is wrong. Colour comes from the user's model, reports a state or marks the one signal, and these three never stand in for each other: a `red` component is not "in error". The one exception is the realization pulse on the canvas.

**The One Signal Rule.** `accent` marks one thing per view: the primary action, the focused control, the selected path or what is live. It is never decoration, and never on headings or in the navbar.

**The Status Rule.** A status is an icon plus a word, never colour alone. Only in a list row may the icon stand alone, when the row's details give the word. Solid fills carry near-black `on-status` text in every theme.

**The Token Rule.** Read every colour from its token (`var(--muted)`, `text-muted`, `bg-base-100`), never a hex. In every theme text holds 4.5:1 on its ground, and large text, focus rings and icons 3:1.

## Typography

**Interface:** Inter Variable (features `cv11`, `ss03`)
**Identifiers and code:** JetBrains Mono Variable
**Netrunner wordmark only:** Archivo Variable (`--font-wordmark`)

All are self-hosted through `@fontsource`, so the app works offline.

### Hierarchy
- **Display:** the landing hero and empty-state headlines only.
- **Title Large:** page titles. **Title:** cards and modals. **Title Small:** panels and sections.
- **Body Large:** card descriptions and landing copy, in `muted`.
- **Body:** the UI default. **Body Small:** hints, timestamps, tooltips.
- **Label:** tags, status blocks, table headers. **Label Small:** canvas meta lines and small counts.
- **Code:** the editor and logs, with inline code at 0.875em. **Code Small:** diagnostic codes, `file:line`, identifiers.

**The Two Voices Rule.** Mono is only for identifiers and code. Everything else is Inter, including tags, statuses, table headers, counts, times and `kbd` keys. Text is sentence case; only Netrunner titles are set in capitals. Counts, scores and timestamps use tabular figures.

**The Identifier Rule.** Identifiers (`flight-controller`, `main.hcl:14`, protocol and tag names, diagnostic codes, handles) are mono in their original case wherever they appear, inputs included. The words around them stay in Inter.

## Layout

- **Spacing:** a 4px base: 12 for row padding, 16 for panels, 24 for card gaps, modals and the grid pitch, 32 for roomy cards.
- **Control heights:** 28px (`sm`: toolbars, inspector, table rows), 36px (default), 44px (`lg`: landing and modal actions).
- **App shell:** navbar, resizable panes, diagnostics strip. The 1px splitters turn `accent` while dragged.
- **Grid texture:** diagram canvases only, never behind text-heavy UI. Minor lines every 24px at 45% of `grid-line`, major lines every 96px, 11px plus-marks where major lines cross.
- **Corner ticks:** `line-strong` with 10px arms, framing systems, empty states and hero objects.
- **Trees:** 20px rows with 12px indent guides.

**The Strip Rule.** The navbar, pane headers and the diagnostics strip are 36px tall with a hairline edge; canvas toolbars are 40px. In the navbar, toolbars and diagnostics strip, items are full-height cells that fill the strip with no inset or gap, and a cell's state floods all of it.

## Elevation & Depth

- **Overlay** (`--shadow-overlay`): only for things that float: the palette, menus, modals, toasts, tooltips, popups and canvas toolbars.
- **Focus** (`--focus-ring`): see States.
- **Scrim** (`--scrim`): behind modals and the palette.

**The Hairline Rule.** Regions are separated by a 1px `line` and the step from `surface` to `bg`. A shadow on anything that does not float is a bug.

## Shapes

Borders come in three weights: the 1px hairline, the 1.5px `border-strong` of default buttons and the 2px `border-emphasis`.

**The Square Rule.** Every corner is square, except `kbd` keys and inline code (2px) and true dots such as the live indicator.

## Components

### States
**The One Response Rule.** Every control answers in the same way: use a row of this table, never a new treatment.

| State | Treatment |
|---|---|
| Hover, quiet (rows, menu items, links in strips, ghost and icon buttons) | `sunken` ground, `ink` text |
| Hover, block (default, primary and danger buttons) | `electric` flood; inverse floods `accent-fill`, danger outline `error-solid` |
| Hover, card that is a link | border turns `line-strong` |
| Highlighted option (menus, comboboxes, palette) | `electric` flood; `accent-fill` in the light palette |
| Selected row | `accent-tint` ground |
| Current page | `ink` on `sunken`, weight 500 |
| Current tab or segment | `ink` with a 2px `ink` underline, or a `surface` segment |
| Focus | 2px `accent` ring with a 2px gap, inset in full-height cells; a field's border also turns `accent` |
| Press | buttons move 1px down and right |
| Disabled | 40% opacity |
| Error | `error` border, `aria-invalid` and a message below |

### Buttons
- **Default:** a `border-strong` ink outline, for secondary actions.
- **Primary:** an `accent-fill` block, one per view.
- **Inverse:** an `inverse` block, where a second primary would be wrong.
- **Danger:** an `error-solid` block, only to confirm a destruction, naming the object ("Delete drone").
- **Danger outline:** `error` outline and text, to open that confirmation.
- **Ghost:** no outline, for dense toolbars.
- **Icon-only:** always has an `aria-label` and a `title`.

### Status blocks and tags
- **Status block:** solid, 28px tall (24px in tables), with a word: Passed, Failed.
- **Status text:** in side panels, the icon and word in Inter 12px in the quiet status colour, with no block.
- **Tag:** a 24px label on `surface` with a `line-strong` hairline, for categories and the live indicator.

### Containers
- **Cards:** `surface` with a `line` border: media, a Title, then a description.
- **Panes:** a Title Small header, an optional count or file name after it, and icon-only actions at the right end.
- **Modals:** 24px padding, a title row with a close button, and a footer with a default Cancel and one primary or danger action, both `lg`.
- **Accordion lists** (`AccordionItem`): a `line` frame with hairlines between rows. A row has an icon, a one or two line summary and an arrow that flips. Long names wrap. One row is open at a time, its details aligned to the summary and its actions last. `md` on pages. In side panels `sm` (12px text, 14px icons) with no side borders: the hairlines run from edge to edge of the panel, and the rows keep its 16px padding.
- **Toasts:** 340px with a `line-strong` border, stacked at the top right below the navbar, at most 3. A solid level mark (info is ink-outlined), a one-line message, at most one action and a dismiss button. Info and success leave after 5s; warnings and errors stay.

### Navigation
- **Navbar:** the molecule mark and "Rhizome" (or the open project's name) in Inter 600, then `muted` workspace links. Search and settings come last.
- **Menus and palette:** 28px items with an icon and a `kbd` shortcut; destructive items come last, in `error`. The palette (Ctrl/⌘K) has grouped rows.

### Diagnostics strip
Collapsed: status blocks with counts, the score, then the strictness control. Expanded rows read severity, location (a link to the Code page), code, message.

### Diagram parts (signature component)
- **Component:** a box on `bg` with a `line-strong` or model-colour outline, a 44px icon cell, a 13px mono name and a `muted` meta line.
- **Ports:** 7px pins on the outline, `bg` fill, `line-strong` stroke.
- **Connections:** orthogonal 1px solid `line-strong` lines, labelled with their identifiers. One that is still being drawn is dashed.
- **Selection:** the only accent on the canvas. The part keeps its outline and gains two nested frames (`line-strong` at 4px, `accent-tint` at 9px) and `accent` square handles, all fading in over 160ms. Its connections turn `accent` at 1.5px.
- **Realization:** while a connection is selected, the ones that realize it on the layers below are drawn at 1.5px, and their line and label frame pulse between `warning-solid` and halfway to `line-strong`. It takes 1s to fade in, so the selected connection changes first. In a connection's breakdown, dashed (4/4) lines lead to the ones that realize it.
- **Systems:** hairline frames with corner ticks, the name cut into the top edge.

### Icons
Lucide line icons only, in `currentColor`, never filled or two-tone. An unknown model icon renders `package`.
- **Size:** 16px in controls and rows, 12–14px in labels, 24px in empty states.
- **Stroke:** 2 by default, 2.5 in buttons, status and toasts, 1.5 on canvas components and at 24px.

### Motion
100ms for hover, press and colour; 150ms for overlays (a fade plus a 4px rise); at most 200ms for panels. `ease-out` in, `ease-in` out, with no bounce, spring or parallax. Under reduced motion nothing moves; overlays only fade.

### Netrunner theme
The same components on black (`data-theme="netrunner"`):
- **Colours:** acid lime is the accent, with black text on fills, and marks the current page and the navbar's 2px edge. Electric ultramarine is the flood.
- **Type:** titles are uppercase and heavy in Inter; only the landing title and navbar brand use wide Archivo.
- **Shape:** 2px control outlines, a hard 6px offset shadow on overlays, and 6px registration squares in the corners of cards, modals and the palette.
- **Motifs**, at most two per view: an electric field behind the landing title, checker markers in empty states, a hazard band on destructive confirmations.

## Do's and Don'ts

### Do:
- **Do** restyle shared controls once in `app.css` (the `rhizome` layer over daisyUI), not with utilities at each call site, and prefer daisyUI components over raw Tailwind.

### Don't:
- **Don't** fill or tint diagram parts, or colour their names: a model colour is only ever the 1px outline and the icon.
- **Don't** use daisyUI's `secondary` or `accent` colour slots. They map to `ink` in light and dark.
- **Don't** use exclamation marks or emoji in UI copy, or gradients and glows in the UI.

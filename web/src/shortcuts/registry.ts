// Every keyboard shortcut in the app, in one list.
//
// The pages keep their actions; what lives here is which key does what,
// where, and when. A page's keydown handler asks `matchShortcut` which
// shortcut (if any) an event is and switches on the returned id, so the keys
// a handler reacts to, the hints the UI prints (`shortcutHint`,
// `ariaKeyShortcuts`) and the help page (ShortcutsHelpModal) all read the
// same entries and cannot drift apart. registry.test.ts fails when two
// shortcuts that can be live at the same time share a chord.
//
// To add a shortcut: add an entry here, switch on its id in the page's
// handler, and print its hint with `shortcutHint(id)`. It shows up on the
// help page by itself.

/**
 * Where a shortcut is live. `global` overlaps every page; page scopes never
 * overlap each other (they are never mounted together). `dialogs` is
 * help-only: keys a focused widget handles itself (see `widget`).
 */
export type ShortcutScope =
  "global" | "modeling" | "inventory" | "interfaces" | "gallery" | "dialogs";

/** The help page's groups, in order. */
export const SCOPES: readonly { scope: ShortcutScope; label: string }[] = [
  { scope: "global", label: "Everywhere" },
  { scope: "modeling", label: "Modeling" },
  { scope: "inventory", label: "Inventory" },
  { scope: "interfaces", label: "Interfaces" },
  { scope: "gallery", label: "Overview gallery" },
  { scope: "dialogs", label: "Dialogs, menus and fields" },
];

export interface Chord {
  /** `KeyboardEvent.key`, lower-cased (`"z"`, `"arrowleft"`, `" "`). */
  key: string;
  /** Ctrl, or Cmd on Apple (either is accepted everywhere). */
  mod?: boolean;
  shift?: boolean;
  /** Held rather than pressed (Space to pan); never matched by keydown. */
  hold?: boolean;
}

/** What is selected on the modeling canvas. */
export interface Selection {
  nodes: number;
  notes: number;
  /** Exactly one node is selected (the one a per-node action means). */
  primaryNode: boolean;
}

export interface Condition {
  /** How the help page words it ("with a node selected"). */
  label: string;
  test: (selection: Selection) => boolean;
}

export interface Shortcut {
  id: string;
  scope: ShortcutScope;
  /** The first chord is the one hints print; the rest are aliases. */
  chords: readonly Chord[];
  label: string;
  when?: Condition;
  /** Edits the model: dropped while someone else holds the project. */
  mutates?: boolean;
  /** Still fires while focus is in a text field. */
  whileTyping?: boolean;
  /** Still fires while a dialog is open. */
  inDialog?: boolean;
  /** Handled by the focused widget itself; listed on the help page only. */
  widget?: boolean;
}

export interface ShortcutContext {
  /** Focus is in a text field (input, textarea, select, contenteditable). */
  typing: boolean;
  dialogOpen: boolean;
  readonly: boolean;
  selection: Selection;
}

/** The parts of a KeyboardEvent matching needs (plain objects in tests). */
export type ShortcutKeyEvent = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
>;

const NODE_SELECTED: Condition = {
  label: "with a node selected",
  test: (s) => s.nodes > 0,
};
const NO_NODE_SELECTED: Condition = {
  label: "with no node selected",
  test: (s) => s.nodes === 0,
};
const ANYTHING_SELECTED: Condition = {
  label: "with a selection",
  test: (s) => s.nodes > 0 || s.notes > 0,
};
const NOTHING_SELECTED: Condition = {
  label: "with nothing selected",
  test: (s) => s.nodes === 0 && s.notes === 0,
};
const ONE_NODE_SELECTED: Condition = {
  label: "with one node selected",
  test: (s) => s.primaryNode,
};

const k = (key: string, extra: Omit<Chord, "key"> = {}): Chord => ({
  key,
  ...extra,
});

export const SHORTCUTS: readonly Shortcut[] = [
  // ── Everywhere ────────────────────────────────────────────────────────
  {
    id: "palette.open",
    scope: "global",
    // Taken on the capture phase, ahead of Monaco's own Ctrl/Cmd-K chords.
    chords: [k("k", { mod: true })],
    label: "Go to a page, file or command",
    whileTyping: true,
    inDialog: true,
  },
  {
    id: "help.open",
    scope: "global",
    chords: [k("?")],
    label: "Show keyboard shortcuts",
  },

  // ── Modeling ──────────────────────────────────────────────────────────
  {
    id: "modeling.undo",
    scope: "modeling",
    chords: [k("z", { mod: true })],
    label: "Undo",
    mutates: true,
    whileTyping: true,
    inDialog: true,
  },
  {
    id: "modeling.redo",
    scope: "modeling",
    chords: [k("y", { mod: true }), k("z", { mod: true, shift: true })],
    label: "Redo",
    mutates: true,
    whileTyping: true,
    inDialog: true,
  },
  {
    id: "modeling.nudge-left",
    scope: "modeling",
    chords: [k("arrowleft")],
    label: "Nudge the selection left",
    mutates: true,
  },
  {
    id: "modeling.nudge-right",
    scope: "modeling",
    chords: [k("arrowright")],
    label: "Nudge the selection right",
    mutates: true,
  },
  {
    id: "modeling.nudge-up",
    scope: "modeling",
    chords: [k("arrowup")],
    label: "Nudge the selection up",
    mutates: true,
  },
  {
    id: "modeling.nudge-down",
    scope: "modeling",
    chords: [k("arrowdown")],
    label: "Nudge the selection down",
    mutates: true,
  },
  {
    id: "modeling.delete",
    scope: "modeling",
    chords: [k("delete"), k("backspace")],
    label: "Hide the selection from this view",
    mutates: true,
  },
  {
    id: "modeling.hide",
    scope: "modeling",
    chords: [k("h"), k("d")],
    label: "Hide the node from this view",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.open-docs",
    scope: "modeling",
    chords: [k("o"), k("j")],
    label: "Jump to documentation",
  },
  {
    id: "modeling.detail-view",
    scope: "modeling",
    // Creating the view is an edit, guarded inside the handler; jumping to
    // an existing one stays live while read-only.
    chords: [k("v")],
    label: "Open or create the node's detailed view",
    when: ONE_NODE_SELECTED,
  },
  {
    id: "modeling.cycle-alignment",
    scope: "modeling",
    chords: [k("t")],
    label: "Cycle text alignment",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.cycle-border",
    scope: "modeling",
    chords: [k("b")],
    label: "Cycle border style",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.cycle-color",
    scope: "modeling",
    chords: [k("c")],
    label: "Cycle color",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.cycle-font",
    scope: "modeling",
    chords: [k("f")],
    label: "Cycle font",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.new-component",
    scope: "modeling",
    chords: [k("c")],
    label: "New component at the pointer",
    when: NO_NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.new-note",
    scope: "modeling",
    chords: [k("n")],
    label: "New note at the pointer",
    mutates: true,
  },
  {
    id: "modeling.view-from-selection",
    scope: "modeling",
    chords: [k("s")],
    label: "Create a new view from the selection",
    when: ANYTHING_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.toggle-snap",
    scope: "modeling",
    chords: [k("s")],
    label: "Toggle snapping",
    when: NOTHING_SELECTED,
  },
  {
    id: "modeling.zoom-to-fill",
    scope: "modeling",
    chords: [k("f")],
    label: "Zoom to fill",
    when: NO_NODE_SELECTED,
  },
  {
    id: "modeling.reset-view",
    scope: "modeling",
    chords: [k("r")],
    label: "Reset view",
  },
  {
    id: "modeling.toggle-grid",
    scope: "modeling",
    chords: [k("g")],
    label: "Toggle grid",
  },
  {
    id: "modeling.pan",
    scope: "modeling",
    // Tracked by KeyboardState.svelte; the drag itself is the canvas's.
    chords: [k(" ", { hold: true })],
    label: "Hold and drag to pan",
  },

  // ── Inventory ─────────────────────────────────────────────────────────
  {
    id: "inventory.undo",
    scope: "inventory",
    chords: [k("z", { mod: true })],
    label: "Undo a rename",
    mutates: true,
    inDialog: true,
  },
  {
    id: "inventory.redo",
    scope: "inventory",
    chords: [
      k("y", { mod: true }),
      k("z", { mod: true, shift: true }),
      k("y", { mod: true, shift: true }),
    ],
    label: "Redo a rename",
    mutates: true,
    inDialog: true,
  },

  // ── Interfaces ────────────────────────────────────────────────────────
  {
    id: "interfaces.focus-search",
    scope: "interfaces",
    chords: [k("s")],
    label: "Focus the scope and filter bar",
  },

  // ── Overview gallery ──────────────────────────────────────────────────
  {
    id: "gallery.previous",
    scope: "gallery",
    chords: [k("arrowleft")],
    label: "Previous view",
  },
  {
    id: "gallery.next",
    scope: "gallery",
    chords: [k("arrowright")],
    label: "Next view",
  },

  // ── Dialogs, menus and fields (handled by the focused widget) ─────────
  {
    id: "dialogs.close",
    scope: "dialogs",
    chords: [k("escape")],
    label: "Close a dialog, menu or suggestion list; cancel a rename",
    widget: true,
  },
  {
    id: "dialogs.confirm",
    scope: "dialogs",
    chords: [k("enter")],
    label: "Confirm, pick the highlighted suggestion or save a field",
    widget: true,
  },
  {
    id: "dialogs.move",
    scope: "dialogs",
    chords: [k("arrowup"), k("arrowdown")],
    label: "Move through a list of suggestions",
    widget: true,
  },
  {
    id: "dialogs.remove-last",
    scope: "dialogs",
    chords: [k("backspace")],
    label: "Remove the last tag or filter from an empty field",
    widget: true,
  },
  {
    id: "dialogs.resize-pane",
    scope: "dialogs",
    chords: [
      k("arrowleft"),
      k("arrowright"),
      k("arrowleft", { shift: true }),
      k("arrowright", { shift: true }),
    ],
    label: "Resize a focused pane divider (Shift for bigger steps)",
    widget: true,
  },
];

const BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));

/** The registry entry for `id`; throws on an unknown id (a typo). */
export function shortcut(id: string): Shortcut {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown shortcut "${id}"`);
  return found;
}

/** Whether two scopes can be live at the same time. */
export function scopesOverlap(a: ShortcutScope, b: ShortcutScope): boolean {
  if (a === "dialogs" || b === "dialogs") return a === b;
  return a === b || a === "global" || b === "global";
}

// A symbol (`?`) is typed with whatever Shift its layout needs, so Shift is
// part of the character, not of the chord.
function isSymbol(key: string): boolean {
  return key.length === 1 && !/[a-z0-9 ]/.test(key);
}

/** Whether two chords are the same keystroke. */
export function chordsCollide(a: Chord, b: Chord): boolean {
  if (a.key !== b.key) return false;
  if ((a.hold ?? false) !== (b.hold ?? false)) return false;
  if ((a.mod ?? false) !== (b.mod ?? false)) return false;
  if (isSymbol(a.key)) return true;
  return (a.shift ?? false) === (b.shift ?? false);
}

function chordMatches(chord: Chord, event: ShortcutKeyEvent): boolean {
  if (chord.hold === true) return false;
  if (event.altKey) return false;
  // Chrome's autofill dispatches keydowns without a key.
  if (typeof event.key !== "string") return false;
  if (event.key.toLowerCase() !== chord.key) return false;
  if ((chord.mod ?? false) !== (event.ctrlKey || event.metaKey)) return false;
  if (isSymbol(chord.key)) return true;
  return (chord.shift ?? false) === event.shiftKey;
}

/**
 * The shortcut `event` triggers in `scope` (plus the global ones when
 * `scope` is a page), or null. Widget keys never match: their widgets handle
 * them. The registry test guarantees at most one entry can match.
 */
export function matchShortcut(
  event: ShortcutKeyEvent,
  scope: ShortcutScope,
  context: ShortcutContext,
): Shortcut | null {
  for (const s of SHORTCUTS) {
    if (s.widget === true || s.scope !== scope) continue;
    if (context.typing && s.whileTyping !== true) continue;
    if (context.dialogOpen && s.inDialog !== true) continue;
    if (context.readonly && s.mutates === true) continue;
    if (s.when && !s.when.test(context.selection)) continue;
    if (s.chords.some((c) => chordMatches(c, event))) return s;
  }
  return null;
}

/** Whether focus is in a place where keys type text. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined") return false;
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable="true"]') !== null
  );
}

/** Whether a modal dialog is open anywhere on the page. */
export function isDialogOpen(): boolean {
  if (typeof document === "undefined") return false;
  return document.querySelector('[role="dialog"], dialog[open]') !== null;
}

/** Whether `userAgent` names an Apple platform (⌘ rather than Ctrl). */
export function isApplePlatform(userAgent: string): boolean {
  return /mac os x|macintosh|iphone|ipad|ipod/i.test(userAgent);
}

function currentUserAgent(): string {
  return typeof navigator === "undefined" ? "" : navigator.userAgent;
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  delete: "Del",
  backspace: "Backspace",
  escape: "Esc",
  enter: "Enter",
  " ": "Space",
};

/** How a chord is written down: `⌘⇧Z` on Apple, `Ctrl+Shift+Z` elsewhere. */
export function formatChord(chord: Chord, apple: boolean): string {
  const key = KEY_NAMES[chord.key] ?? chord.key.toUpperCase();
  const shift = chord.shift === true && !isSymbol(chord.key);
  if (apple) {
    return `${chord.mod === true ? "⌘" : ""}${shift ? "⇧" : ""}${key}`;
  }
  return [chord.mod === true ? "Ctrl" : "", shift ? "Shift" : "", key]
    .filter((part) => part !== "")
    .join("+");
}

/** The primary chord of shortcut `id`, as this platform writes it. */
export function shortcutHint(
  id: string,
  userAgent: string = currentUserAgent(),
): string {
  const first = shortcut(id).chords[0];
  return first ? formatChord(first, isApplePlatform(userAgent)) : "";
}

const ARIA_KEY_NAMES: Readonly<Record<string, string>> = {
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  delete: "Delete",
  backspace: "Backspace",
  escape: "Escape",
  enter: "Enter",
  " ": "Space",
};

/** Every chord of shortcut `id`, in `aria-keyshortcuts` syntax. */
export function ariaKeyShortcuts(id: string): string {
  return shortcut(id)
    .chords.filter((c) => c.hold !== true)
    .flatMap((c) => {
      const key = ARIA_KEY_NAMES[c.key] ?? c.key;
      const shift = c.shift === true && !isSymbol(c.key) ? "Shift+" : "";
      return c.mod === true
        ? [`Control+${shift}${key}`, `Meta+${shift}${key}`]
        : [`${shift}${key}`];
    })
    .join(" ");
}

// Every keyboard shortcut in the app, in one list.
//
// The pages keep their actions; what lives here is which key does what,
// where, and when. A page's keydown handler passes `handleShortcut` one
// action per shortcut of its scope (a typed map: a missing, extra or
// misspelt id is a compile error), so the keys
// a handler reacts to, the hints the UI prints (`shortcutHint`,
// `ariaKeyShortcuts`) and the help page (ShortcutsHelpModal) all read the
// same entries and cannot drift apart. registry.test.ts fails when two
// shortcuts that can be live at the same time share a chord.
//
// To add a shortcut: add an entry here, add its action to the page's
// handler map (the build fails until you do), and print its hint with
// `shortcutHint(id)`. It shows up on the
// help page by itself.

/**
 * Where a shortcut is live. `global` overlaps every page; page scopes never
 * overlap each other (they are never mounted together). `dialogs` is
 * help-only: keys a focused widget handles itself (see `helpOnly`).
 */
export type ShortcutScope =
  | "global"
  | "modeling"
  | "connections"
  | "inventory"
  | "interfaces"
  | "gallery"
  | "code"
  | "dialogs";

/** The help page's groups, in order. */
export const SCOPES: readonly { scope: ShortcutScope; label: string }[] = [
  { scope: "global", label: "Everywhere" },
  { scope: "modeling", label: "Modeling" },
  { scope: "connections", label: "Connections" },
  { scope: "inventory", label: "Inventory" },
  { scope: "interfaces", label: "Interfaces" },
  { scope: "gallery", label: "Overview gallery" },
  { scope: "code", label: "Code" },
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
  /** Sub-heading within the scope on the help page ("Editing"). */
  section?: string;
  /** Edits the model: dropped while someone else holds the project. */
  mutates?: boolean;
  /** Still fires while focus is in a text field. */
  whileTyping?: boolean;
  /** Still fires while a dialog is open. */
  inDialog?: boolean;
  /**
   * Handled outside `matchShortcut` (a focused widget's own keys, the held
   * Space KeyboardState tracks): listed on the help page, never matched,
   * and needs no handler.
   */
  helpOnly?: boolean;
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
const ONE_NODE_SELECTED: Condition = {
  label: "with one node selected",
  test: (s) => s.primaryNode,
};

const k = (key: string, extra: Omit<Chord, "key"> = {}): Chord => ({
  key,
  ...extra,
});

export const SHORTCUTS = [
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
    section: "Editing",
    chords: [k("z", { mod: true })],
    label: "Undo",
    mutates: true,
    whileTyping: true,
    inDialog: true,
  },
  {
    id: "modeling.redo",
    scope: "modeling",
    section: "Editing",
    chords: [k("y", { mod: true }), k("z", { mod: true, shift: true })],
    label: "Redo",
    mutates: true,
    whileTyping: true,
    inDialog: true,
  },
  {
    id: "modeling.nudge-left",
    scope: "modeling",
    section: "Editing",
    chords: [k("arrowleft")],
    label: "Nudge the selection left",
    mutates: true,
  },
  {
    id: "modeling.nudge-right",
    scope: "modeling",
    section: "Editing",
    chords: [k("arrowright")],
    label: "Nudge the selection right",
    mutates: true,
  },
  {
    id: "modeling.nudge-up",
    scope: "modeling",
    section: "Editing",
    chords: [k("arrowup")],
    label: "Nudge the selection up",
    mutates: true,
  },
  {
    id: "modeling.nudge-down",
    scope: "modeling",
    section: "Editing",
    chords: [k("arrowdown")],
    label: "Nudge the selection down",
    mutates: true,
  },
  {
    id: "modeling.delete",
    scope: "modeling",
    section: "Editing",
    chords: [k("delete"), k("backspace")],
    label: "Hide the selection from this view",
    mutates: true,
  },
  {
    id: "modeling.hide",
    scope: "modeling",
    section: "Editing",
    chords: [k("d")],
    label: "Hide the node from this view",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.open-docs",
    scope: "modeling",
    section: "Create and navigate",
    chords: [k("o")],
    label: "Jump to documentation",
  },
  {
    id: "modeling.detail-view",
    scope: "modeling",
    section: "Create and navigate",
    // Creating the view is an edit, guarded inside the handler; jumping to
    // an existing one stays live while read-only.
    chords: [k("v")],
    label: "Open or create the node's detailed view",
    when: ONE_NODE_SELECTED,
  },
  {
    id: "modeling.cycle-alignment",
    scope: "modeling",
    section: "Node style",
    chords: [k("t")],
    label: "Cycle text alignment",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.cycle-border",
    scope: "modeling",
    section: "Node style",
    chords: [k("b")],
    label: "Cycle border style",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.cycle-color",
    scope: "modeling",
    section: "Node style",
    chords: [k("c")],
    label: "Cycle color",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.cycle-font-size",
    scope: "modeling",
    section: "Node style",
    chords: [k("s")],
    label: "Cycle font size",
    when: NODE_SELECTED,
    mutates: true,
  },
  {
    id: "modeling.new-comment",
    scope: "modeling",
    section: "Create and navigate",
    chords: [k("c")],
    label: "New comment at the pointer",
    // With a node selected, C cycles its color instead.
    when: NO_NODE_SELECTED,
  },
  {
    id: "modeling.new-note",
    scope: "modeling",
    section: "Create and navigate",
    chords: [k("n")],
    label: "New note at the pointer",
    mutates: true,
  },
  {
    id: "modeling.zoom-to-fill",
    scope: "modeling",
    section: "Canvas",
    chords: [k("f")],
    label: "Zoom to fill",
  },
  {
    id: "modeling.reset-view",
    scope: "modeling",
    section: "Canvas",
    chords: [k("r")],
    label: "Reset view",
  },
  {
    id: "modeling.toggle-grid",
    scope: "modeling",
    section: "Canvas",
    chords: [k("g")],
    label: "Toggle grid",
  },
  {
    id: "modeling.pan",
    scope: "modeling",
    section: "Canvas",
    // Tracked by KeyboardState.svelte; the drag itself is the canvas's.
    chords: [k(" ", { hold: true })],
    label: "Hold and drag to pan",
    helpOnly: true,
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
  {
    id: "inventory.zoom-to-fill",
    scope: "inventory",
    chords: [k("f")],
    label: "Zoom to fill",
  },
  {
    id: "inventory.toggle-grid",
    scope: "inventory",
    chords: [k("g")],
    label: "Toggle grid",
  },

  {
    id: "connections.undo",
    scope: "connections",
    chords: [k("z", { mod: true })],
    label: "Undo an edit",
    mutates: true,
  },
  {
    id: "connections.redo",
    scope: "connections",
    chords: [
      k("y", { mod: true }),
      k("z", { mod: true, shift: true }),
      k("y", { mod: true, shift: true }),
    ],
    label: "Redo an edit",
    mutates: true,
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

  // ── Code ──────────────────────────────────────────────────────────────
  {
    id: "code.run-script",
    scope: "code",
    // Taken on the capture phase, ahead of Monaco, which adds a line with it.
    chords: [k("enter", { mod: true })],
    label: "Run the open script",
    whileTyping: true,
  },

  // ── Dialogs, menus and fields (handled by the focused widget) ─────────
  {
    id: "dialogs.close",
    scope: "dialogs",
    chords: [k("escape")],
    label: "Close a dialog, menu or suggestion list; cancel a rename",
    helpOnly: true,
  },
  {
    id: "dialogs.confirm",
    scope: "dialogs",
    chords: [k("enter")],
    label: "Confirm, pick the highlighted suggestion or save a field",
    helpOnly: true,
  },
  {
    id: "dialogs.move",
    scope: "dialogs",
    chords: [k("arrowup"), k("arrowdown")],
    label: "Move through a list of suggestions",
    helpOnly: true,
  },
  {
    id: "dialogs.remove-last",
    scope: "dialogs",
    chords: [k("backspace")],
    label: "Remove the last tag or filter from an empty field",
    helpOnly: true,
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
    label: "Resize a focused pane divider",
    helpOnly: true,
  },
] as const satisfies readonly Shortcut[];

type Entry = (typeof SHORTCUTS)[number];

/**
 * Every shortcut id, as a type: a typo in a hint, a handler map or an id
 * comparison is a compile error, not a key that silently does nothing.
 */
export type ShortcutId = Entry["id"];

/** A registry entry whose id TypeScript knows. */
export type KnownShortcut = Shortcut & { id: ShortcutId };

/** The ids of `scope` that a page must handle (help-only ones excluded). */
export type HandledShortcutId<S extends ShortcutScope> = Exclude<
  Extract<Entry, { scope: S }>,
  { helpOnly: true }
>["id"];

/** One action per shortcut of a scope: missing or unknown ids don't compile. */
export type ShortcutHandlers<S extends ShortcutScope> = Record<
  HandledShortcutId<S>,
  () => void
>;

const ALL: readonly KnownShortcut[] = SHORTCUTS;
const BY_ID = new Map(ALL.map((s) => [s.id, s]));

/** The registry entry for `id`; throws on an unknown id (a typo). */
export function shortcut(id: ShortcutId): KnownShortcut {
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
 * `scope` is a page), or null. Help-only keys never match: something else
 * handles them. The registry test guarantees at most one entry can match.
 */
export function matchShortcut(
  event: ShortcutKeyEvent,
  scope: ShortcutScope,
  context: ShortcutContext,
): KnownShortcut | null {
  for (const s of ALL) {
    if (s.helpOnly === true || s.scope !== scope) continue;
    if (context.typing && s.whileTyping !== true) continue;
    if (context.dialogOpen && s.inDialog !== true) continue;
    if (context.readonly && s.mutates === true) continue;
    if (s.when && !s.when.test(context.selection)) continue;
    if (s.chords.some((c) => chordMatches(c, event))) return s;
  }
  return null;
}

/**
 * Runs the handler of the shortcut `event` triggers in `scope`, if any, and
 * cancels the key's default. `handlers` must name every shortcut of the
 * scope, so adding one to the registry fails to compile until the page
 * handles it. Returns whether a shortcut ran.
 */
export function handleShortcut<S extends ShortcutScope>(
  event: KeyboardEvent,
  scope: S,
  context: ShortcutContext,
  handlers: ShortcutHandlers<S>,
): boolean {
  const match = matchShortcut(event, scope, context);
  if (match === null) return false;
  const handler = (handlers as Partial<Record<ShortcutId, () => void>>)[
    match.id
  ];
  if (handler === undefined) return false;
  event.preventDefault();
  handler();
  return true;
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
  id: ShortcutId,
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
export function ariaKeyShortcuts(id: ShortcutId): string {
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

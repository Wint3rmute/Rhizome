import { describe, expect, it } from "vitest";
import {
  SHORTCUTS,
  SCOPES,
  ariaKeyShortcuts,
  chordsCollide,
  formatChord,
  handleShortcut,
  isApplePlatform,
  matchShortcut,
  scopesOverlap,
  shortcut,
  shortcutHint,
  type Selection,
  type Shortcut,
  type ShortcutContext,
  type ShortcutHandlers,
  type ShortcutScope,
} from "./registry";

// Every selection the modeling canvas can be in, for the conflict check:
// no node / one node (the primary) / several, each with and without notes.
const SELECTIONS: Selection[] = [0, 1, 2].flatMap((nodes) =>
  [0, 1].map((notes) => ({ nodes, notes, primaryNode: nodes === 1 })),
);

function whensOverlap(a: Shortcut, b: Shortcut): boolean {
  return SELECTIONS.some(
    (s) => (a.when?.test(s) ?? true) && (b.when?.test(s) ?? true),
  );
}

function key(
  k: string,
  mods: Partial<
    Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey">
  > = {},
) {
  return {
    key: k,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  };
}

const NOTHING: Selection = { nodes: 0, notes: 0, primaryNode: false };
const ONE_NODE: Selection = { nodes: 1, notes: 0, primaryNode: true };
const ONE_NOTE: Selection = { nodes: 0, notes: 1, primaryNode: false };

function ctx(overrides: Partial<ShortcutContext> = {}): ShortcutContext {
  return {
    typing: false,
    dialogOpen: false,
    readonly: false,
    selection: NOTHING,
    ...overrides,
  };
}

function idFor(
  event: ReturnType<typeof key>,
  scope: ShortcutScope,
  context: Partial<ShortcutContext> = {},
): string | null {
  return matchShortcut(event, scope, ctx(context))?.id ?? null;
}

describe("shortcut registry", () => {
  it("throws on an unknown id, so a typo in a hint fails loudly", () => {
    expect(shortcut("modeling.hide").label).not.toBe("");
    // @ts-expect-error -- an unknown id does not compile either.
    expect(() => shortcut("modeling.hdie")).toThrow(/Unknown shortcut/);
  });

  it("has unique ids", () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every shortcut a label, a chord and a known scope", () => {
    for (const s of SHORTCUTS) {
      expect(s.label, s.id).not.toBe("");
      expect(s.chords.length, s.id).toBeGreaterThan(0);
      expect(
        SCOPES.map((g) => g.scope),
        s.id,
      ).toContain(s.scope);
    }
  });

  // The point of the registry: two shortcuts that can be live at the same
  // time (overlapping scopes, overlapping selection conditions) never share a
  // chord. The deliberate double meanings (C, F, S) pass because they are
  // declared on disjoint selections.
  it("has no conflicting chords", () => {
    const conflicts: string[] = [];
    // Help-only keys are checked too: the widget keys collide only within
    // their own scope.
    const live: readonly Shortcut[] = SHORTCUTS;
    for (const [i, a] of live.entries()) {
      for (const b of live.slice(i + 1)) {
        if (!scopesOverlap(a.scope, b.scope)) continue;
        if (!whensOverlap(a, b)) continue;
        for (const ca of a.chords) {
          for (const cb of b.chords) {
            if (chordsCollide(ca, cb)) {
              conflicts.push(`${a.id} / ${b.id}: ${formatChord(ca, false)}`);
            }
          }
        }
      }
    }
    expect(conflicts).toEqual([]);
  });

  // Chords the browser or OS keeps for itself: a page cannot (or should not)
  // take them, so a shortcut on one would be dead or hostile.
  it("takes no chord the browser reserves", () => {
    const reserved = ["w", "t", "n", "r", "l", "q", "tab"];
    for (const s of SHORTCUTS) {
      for (const c of s.chords) {
        if (c.mod) expect(reserved, s.id).not.toContain(c.key);
      }
    }
  });

  it("documents every page scope in the help page order", () => {
    const used = new Set(SHORTCUTS.map((s) => s.scope));
    for (const scope of used) {
      expect(SCOPES.map((g) => g.scope)).toContain(scope);
    }
  });
});

describe("matchShortcut", () => {
  it("opens the palette with Ctrl or Cmd K, even while typing", () => {
    expect(idFor(key("k", { ctrlKey: true }), "global")).toBe("palette.open");
    expect(idFor(key("K", { metaKey: true }), "global", { typing: true })).toBe(
      "palette.open",
    );
    // Alt is how AltGr/Option types characters; Shift is a different chord.
    expect(idFor(key("k", { ctrlKey: true, altKey: true }), "global")).toBe(
      null,
    );
    expect(idFor(key("k", { ctrlKey: true, shiftKey: true }), "global")).toBe(
      null,
    );
  });

  it("runs a script with Ctrl or Cmd Enter, from the editor too", () => {
    const typing = { typing: true };
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(idFor(key("Enter", mod), "code", typing)).toBe("code.run-script");
    }
    expect(idFor(key("Enter"), "code", typing)).toBe(null);
  });

  it("opens the help page with ?, which is typed with Shift", () => {
    expect(idFor(key("?", { shiftKey: true }), "global")).toBe("help.open");
    expect(
      idFor(key("?", { shiftKey: true }), "global", { typing: true }),
    ).toBe(null);
    expect(
      idFor(key("?", { shiftKey: true }), "global", { dialogOpen: true }),
    ).toBe(null);
  });

  it("does not match a page's shortcut on another page", () => {
    expect(idFor(key("n"), "inventory")).toBe(null);
    expect(idFor(key("n"), "modeling")).toBe("modeling.new-note");
  });

  it("matches grid and zoom-to-fill shortcuts in Inventory too", () => {
    expect(idFor(key("g"), "inventory")).toBe("inventory.toggle-grid");
    expect(idFor(key("f"), "inventory")).toBe("inventory.zoom-to-fill");
    expect(idFor(key("g"), "inventory", { readonly: true })).toBe(
      "inventory.toggle-grid",
    );
    expect(idFor(key("g"), "inventory", { typing: true })).toBe(null);
    expect(idFor(key("g"), "inventory", { dialogOpen: true })).toBe(null);
    expect(idFor(key("f"), "inventory", { dialogOpen: true })).toBe(null);
  });

  it("splits C and S on whether something is selected", () => {
    expect(idFor(key("c"), "modeling")).toBe("modeling.new-comment");
    expect(idFor(key("c"), "modeling", { selection: ONE_NODE })).toBe(
      "modeling.cycle-color",
    );
    expect(idFor(key("f"), "modeling")).toBe("modeling.zoom-to-fill");
    // F always frames the diagram, selected node or not.
    expect(idFor(key("f"), "modeling", { selection: ONE_NODE })).toBe(
      "modeling.zoom-to-fill",
    );
    // S cycles the font size of a selected node; with no node it does nothing.
    expect(idFor(key("s"), "modeling")).toBe(null);
    expect(idFor(key("s"), "modeling", { selection: ONE_NOTE })).toBe(null);
    expect(idFor(key("s"), "modeling", { selection: ONE_NODE })).toBe(
      "modeling.cycle-font-size",
    );
  });

  it("hides with D and opens docs with O, with no H or J duplicates", () => {
    expect(idFor(key("d"), "modeling", { selection: ONE_NODE })).toBe(
      "modeling.hide",
    );
    expect(idFor(key("h"), "modeling", { selection: ONE_NODE })).toBe(null);
    expect(idFor(key("o"), "modeling")).toBe("modeling.open-docs");
    expect(idFor(key("j"), "modeling")).toBe(null);
  });

  it("opens the detail view only with one node selected", () => {
    expect(idFor(key("v"), "modeling")).toBe(null);
    expect(idFor(key("v"), "modeling", { selection: ONE_NODE })).toBe(
      "modeling.detail-view",
    );
  });

  it("drops editing shortcuts while read-only, keeps navigation", () => {
    const frozen = { readonly: true, selection: ONE_NODE };
    expect(idFor(key("Delete"), "modeling", frozen)).toBe(null);
    expect(idFor(key("c"), "modeling", frozen)).toBe(null);
    // Commenting is not a model edit: it stays live.
    expect(idFor(key("c"), "modeling", { readonly: true })).toBe(
      "modeling.new-comment",
    );
    expect(idFor(key("ArrowLeft"), "modeling", frozen)).toBe(null);
    expect(idFor(key("z", { ctrlKey: true }), "modeling", frozen)).toBe(null);
    expect(idFor(key("r"), "modeling", frozen)).toBe("modeling.reset-view");
    expect(idFor(key("o"), "modeling", frozen)).toBe("modeling.open-docs");
    expect(idFor(key("g"), "modeling", { readonly: true })).toBe(
      "modeling.toggle-grid",
    );
  });

  it("ignores canvas keys while typing or with a dialog open", () => {
    expect(idFor(key("g"), "modeling", { typing: true })).toBe(null);
    expect(idFor(key("Backspace"), "modeling", { dialogOpen: true })).toBe(
      null,
    );
    expect(idFor(key("g", { shiftKey: true }), "modeling")).toBe(null);
    expect(idFor(key("g", { altKey: true }), "modeling")).toBe(null);
  });

  it("routes Modeling undo and redo even from a field", () => {
    expect(
      idFor(key("z", { ctrlKey: true }), "modeling", { typing: true }),
    ).toBe("modeling.undo");
    expect(idFor(key("y", { metaKey: true }), "modeling")).toBe(
      "modeling.redo",
    );
    expect(idFor(key("Z", { ctrlKey: true, shiftKey: true }), "modeling")).toBe(
      "modeling.redo",
    );
  });

  it("keeps a field's own undo in Inventory", () => {
    expect(idFor(key("z", { ctrlKey: true }), "inventory")).toBe(
      "inventory.undo",
    );
    expect(
      idFor(key("z", { ctrlKey: true }), "inventory", { typing: true }),
    ).toBe(null);
  });

  it("never matches help-only keys", () => {
    expect(idFor(key("Escape"), "dialogs")).toBe(null);
    expect(idFor(key(" "), "modeling")).toBe(null);
  });
});

describe("formatChord", () => {
  it("writes modifiers per platform", () => {
    const palette = { key: "k", mod: true };
    expect(formatChord(palette, true)).toBe("⌘K");
    expect(formatChord(palette, false)).toBe("Ctrl+K");
    const redo = { key: "z", mod: true, shift: true };
    expect(formatChord(redo, true)).toBe("⌘⇧Z");
    expect(formatChord(redo, false)).toBe("Ctrl+Shift+Z");
  });

  it("names special keys", () => {
    expect(formatChord({ key: "arrowleft" }, false)).toBe("←");
    expect(formatChord({ key: "delete" }, false)).toBe("Del");
    expect(formatChord({ key: " ", hold: true }, false)).toBe("Space");
    expect(formatChord({ key: "?" }, false)).toBe("?");
  });

  it("gives the primary chord as the hint", () => {
    expect(shortcutHint("modeling.hide")).toBe("D");
    expect(shortcutHint("modeling.delete")).toBe("Del");
    expect(shortcutHint("palette.open", "Macintosh")).toBe("⌘K");
  });
});

describe("ariaKeyShortcuts", () => {
  it("lists both modifiers for a Ctrl/Cmd chord", () => {
    expect(ariaKeyShortcuts("palette.open")).toBe("Control+k Meta+k");
  });

  it("names keys the way aria-keyshortcuts does", () => {
    expect(ariaKeyShortcuts("interfaces.focus-search")).toBe("s");
    expect(ariaKeyShortcuts("gallery.previous")).toBe("ArrowLeft");
  });
});

describe("isApplePlatform", () => {
  it("recognises Apple user agents", () => {
    expect(isApplePlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X)")).toBe(
      true,
    );
    expect(isApplePlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe(false);
  });
});

describe("handleShortcut", () => {
  function event(k: string) {
    let prevented = false;
    return {
      ...key(k),
      preventDefault: () => {
        prevented = true;
      },
      get prevented() {
        return prevented;
      },
    };
  }

  it("runs the matched shortcut's handler and cancels the key", () => {
    const calls: string[] = [];
    const e = event("ArrowRight");
    const ran = handleShortcut(
      e as unknown as KeyboardEvent,
      "gallery",
      ctx(),
      {
        "gallery.previous": () => calls.push("previous"),
        "gallery.next": () => calls.push("next"),
      },
    );
    expect(ran).toBe(true);
    expect(calls).toEqual(["next"]);
    expect(e.prevented).toBe(true);
  });

  it("leaves an unmatched key alone", () => {
    const e = event("x");
    const ran = handleShortcut(
      e as unknown as KeyboardEvent,
      "gallery",
      ctx(),
      {
        "gallery.previous": () => {},
        "gallery.next": () => {},
      },
    );
    expect(ran).toBe(false);
    expect(e.prevented).toBe(false);
  });

  it("requires a handler for every shortcut of the scope", () => {
    // @ts-expect-error -- gallery.next has no handler.
    const missing: ShortcutHandlers<"gallery"> = {
      "gallery.previous": () => {},
    };
    expect(missing).toBeDefined();
  });
});

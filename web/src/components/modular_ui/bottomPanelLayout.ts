// The layout state of a panel docked at the bottom: its height in pixels plus
// whether it is open, persisted across reloads. Each panel defines its store
// once (diagnosticsLayout.ts, the connection breakdown's details).
//
// Same guarded, validated storage idiom as `lastView.ts` and the side-panel
// stores (`paneLayout.ts`): a namespaced key, JSON-encoded value, and a
// validated read so garbage never reaches the layout. Deliberately
// dependency-free so the logic is unit-testable in isolation.

/** Serializable layout state of a bottom panel. */
export interface BottomPanelLayout {
  /** Height of the open panel in pixels. */
  height: number;
  /** Whether the panel is open. */
  expanded: boolean;
}

export interface BottomPanelOptions {
  /** localStorage key holding the JSON-encoded layout. */
  key: string;
  defaults: BottomPanelLayout;
  /** Clamp bounds for the height in pixels. */
  minHeight: number;
  maxHeight: number;
}

function layoutStore(): Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
> | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    // Private browsing etc. — persistence simply does not happen.
    return null;
  }
}

export function createBottomPanelLayout({
  key,
  defaults,
  minHeight,
  maxHeight,
}: BottomPanelOptions) {
  /** Clamps a panel height to the allowed [min, max] range. */
  const clamp = (height: number): number =>
    Number.isFinite(height)
      ? Math.min(maxHeight, Math.max(minHeight, height))
      : defaults.height;

  /**
   * Coerces an arbitrary value into a valid layout, falling back to defaults
   * field-by-field so a partially corrupt entry still preserves what it can.
   */
  const coerce = (value: unknown): BottomPanelLayout => {
    if (typeof value !== "object" || value === null) return { ...defaults };
    const { height, expanded } = value as Record<string, unknown>;
    return {
      height: typeof height === "number" ? clamp(height) : defaults.height,
      expanded: typeof expanded === "boolean" ? expanded : defaults.expanded,
    };
  };

  /** Reads the persisted layout, or defaults when nothing usable was stored. */
  const read = (): BottomPanelLayout => {
    try {
      const raw = layoutStore()?.getItem(key) ?? null;
      if (raw === null) return { ...defaults };
      return coerce(JSON.parse(raw) as unknown);
    } catch {
      return { ...defaults };
    }
  };

  /** Persists the layout. Quiet when storage is unavailable. */
  const write = (layout: BottomPanelLayout): void => {
    try {
      layoutStore()?.setItem(key, JSON.stringify(layout));
    } catch {
      // Storage unwritable: the layout just does not survive reload.
    }
  };

  /**
   * Drops the persisted layout — test seam for hermetic stories, and the
   * right call when a layout needs resetting.
   */
  const forget = (): void => {
    try {
      layoutStore()?.removeItem(key);
    } catch {
      // Storage unwritable: nothing to forget.
    }
  };

  /** Returns the layout with the panel open, preserving its height. */
  const expand = (layout: BottomPanelLayout): BottomPanelLayout => ({
    ...layout,
    expanded: true,
  });

  /** Returns the layout with the panel closed, preserving its height. */
  const collapse = (layout: BottomPanelLayout): BottomPanelLayout => ({
    ...layout,
    expanded: false,
  });

  /**
   * Returns the layout with the panel resized, clamped to [min, max].
   * The open flag is untouched so a resize never opens or closes the panel.
   */
  const resize = (
    layout: BottomPanelLayout,
    height: number,
  ): BottomPanelLayout => ({ ...layout, height: clamp(height) });

  return { clamp, coerce, read, write, forget, expand, collapse, resize };
}

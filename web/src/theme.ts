// Pure theme logic — no DOM/localStorage access at module level, so it
// stays unit-testable in the pure-function vitest environment (see the
// comment in vite.config.ts). The Svelte wrapper (ThemeState.svelte) owns
// all browser side effects and storage I/O.
//
// A theme has two distinct concepts:
//   - selection: what the user has chosen — "auto" (follow the browser),
//     or an explicit pin to "light", "dark" or "netrunner". This is what gets
//     persisted.
//   - resolved: the concrete theme actually applied to the page. daisyUI
//     never sees "auto" in <html data-theme>.
//
// Netrunner is the opt-in third theme (acid lime and ultramarine on black):
// only an explicit pin applies it, "auto" never resolves to it, and it counts
// as a dark theme wherever the code needs to pick a light or dark variant.

export type ResolvedTheme = "light" | "dark" | "netrunner";
export type ThemeSelection = "auto" | ResolvedTheme;

export const THEME_STORAGE_KEY = "THEME";

export function isThemeSelection(value: unknown): value is ThemeSelection {
  return (
    value === "auto" ||
    value === "light" ||
    value === "dark" ||
    value === "netrunner"
  );
}

/** Whether a theme is drawn on a dark ground (dark and Netrunner). */
export function isDarkTheme(theme: ResolvedTheme): boolean {
  return theme !== "light";
}

/**
 * Parse a raw localStorage value into a valid selection. Accepts both the
 * legacy raw format ("dark") and JSON-encoded values (`"dark"`, in case
 * older code wrote through JSON.stringify). Anything unusable — missing,
 * corrupt, or an unknown value — resolves to "auto", which is the new
 * startup default per the "respect the browser's theme" task.
 */
export function loadSelection(raw: string | null): ThemeSelection {
  if (raw === null) return "auto";
  const trimmed = raw.trim();
  if (isThemeSelection(trimmed)) return trimmed;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isThemeSelection(parsed) ? parsed : "auto";
  } catch {
    return "auto";
  }
}

/** Map a selection + OS preference to the theme applied on the page. */
export function resolveTheme(
  selection: ThemeSelection,
  prefersDark: boolean,
): ResolvedTheme {
  if (selection !== "auto") return selection;
  return prefersDark ? "dark" : "light";
}

/**
 * Cycling pins the next theme in light → dark → netrunner → light order —
 * switching away from auto is what makes the choice explicit.
 */
export function nextSelectionOnCycle(resolved: ResolvedTheme): ThemeSelection {
  if (resolved === "light") return "dark";
  if (resolved === "dark") return "netrunner";
  return "light";
}

/**
 * The colour the browser paints its own chrome (toolbar, address bar) for a
 * theme — i.e. the page's own background, so the two read as one surface.
 *
 * Without a `<meta name="theme-color">` the browser infers this from painted
 * content instead, and re-infers on every repaint — which is how opening the
 * palette could shift the toolbar. Pinning it removes the inference.
 *
 * These are the design system's `bg` token per theme (the page ground, in
 * design/tokens.json); Netrunner shares dark's black. Literals rather than
 * read from the CSS custom property because a `<meta>` `content` has to be a
 * literal colour string, and `#RRGGBB` is the one form every browser accepts.
 */
export function chromeColorFor(theme: ResolvedTheme): string {
  return theme === "light" ? "#F7F7F7" : "#0A0A0A";
}

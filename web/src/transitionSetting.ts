// Pure transition-duration setting logic — no DOM/localStorage access at
// module level, so it stays unit-testable in the pure-function vitest
// environment (see vite.config.ts). The Svelte wrapper
// (TransitionState.svelte.ts) owns all browser side effects and storage I/O.

// Two durations: a view switch (the camera flies to another view) and an
// undo/redo or remote edit (the nodes move within the view), which reads
// better quicker. Both share the range and the parsing below.
export const TRANSITION_MS_STORAGE_KEY = "RHIZOME_TRANSITION_MS";
export const TRANSITION_MS_DEFAULT = 800;
export const UNDO_TRANSITION_MS_STORAGE_KEY = "RHIZOME_UNDO_TRANSITION_MS";
export const UNDO_TRANSITION_MS_DEFAULT = 250;
export const TRANSITION_MS_MIN = 0;
export const TRANSITION_MS_MAX = 3000;

/** Clamp to [MIN, MAX] and round. Non-finite values fall back to `fallback`. */
export function clampTransitionMs(
  value: number,
  fallback: number = TRANSITION_MS_DEFAULT,
): number {
  if (!Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  return Math.min(TRANSITION_MS_MAX, Math.max(TRANSITION_MS_MIN, rounded));
}

/**
 * Parse a raw localStorage value into a valid duration. Accepts both the
 * raw format ("500") and JSON-encoded values (`"500"`, `500`). Anything
 * unusable — missing, corrupt, or non-numeric — resolves to the default.
 */
export function parseTransitionMs(
  raw: string | null,
  fallback: number = TRANSITION_MS_DEFAULT,
): number {
  if (raw === null) return fallback;
  const trimmed = raw.trim();
  if (trimmed === "") return fallback;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "number") return clampTransitionMs(parsed, fallback);
    if (typeof parsed === "string") {
      const num = Number(parsed.trim());
      if (Number.isFinite(num)) return clampTransitionMs(num, fallback);
    }
  } catch {
    // Not JSON — fall through to the plain-number parse below.
  }
  const num = Number(trimmed);
  if (Number.isFinite(num)) return clampTransitionMs(num, fallback);
  return fallback;
}

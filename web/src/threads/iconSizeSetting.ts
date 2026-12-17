// Diameter in diagram units, before the viewport transform.
export const THREAD_ICON_SIZE_STORAGE_KEY = "RHIZOME_THREAD_ICON_SIZE";
export const THREAD_ICON_SIZE_DEFAULT = 20;
export const THREAD_ICON_SIZE_MIN = 16;
export const THREAD_ICON_SIZE_MAX = 72;

export function clampThreadIconSize(value: number): number {
  if (!Number.isFinite(value)) return THREAD_ICON_SIZE_DEFAULT;
  return Math.min(
    THREAD_ICON_SIZE_MAX,
    Math.max(THREAD_ICON_SIZE_MIN, Math.round(value)),
  );
}

export function parseThreadIconSize(raw: string | null): number {
  if (!raw?.trim()) return THREAD_ICON_SIZE_DEFAULT;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    value = raw;
  }
  if (typeof value === "number") return clampThreadIconSize(value);
  if (typeof value === "string" && value.trim())
    return clampThreadIconSize(Number(value));
  return THREAD_ICON_SIZE_DEFAULT;
}

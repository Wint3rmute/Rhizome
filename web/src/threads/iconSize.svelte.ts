import { safeGetItem, safeSetItem } from "../safeStorage";

// Diameter in diagram units, before the viewport transform.
const key = "RHIZOME_THREAD_ICON_SIZE";
export const THREAD_ICON_SIZE_DEFAULT = 36;
export const THREAD_ICON_SIZE_MIN = 16;
export const THREAD_ICON_SIZE_MAX = 72;

function normalize(value: number): number {
  if (!Number.isFinite(value)) return THREAD_ICON_SIZE_DEFAULT;
  return Math.min(
    THREAD_ICON_SIZE_MAX,
    Math.max(THREAD_ICON_SIZE_MIN, Math.round(value)),
  );
}

const stored = safeGetItem(key);
let size = $state(
  normalize(stored?.trim() ? Number(stored) : THREAD_ICON_SIZE_DEFAULT),
);

export function getThreadIconSize(): number {
  return size;
}

export function setThreadIconSize(value: number): void {
  size = normalize(value);
  safeSetItem(key, String(size));
}

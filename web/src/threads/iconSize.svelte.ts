import { safeGetItem, safeSetItem } from "../safeStorage";
import {
  clampThreadIconSize,
  parseThreadIconSize,
  THREAD_ICON_SIZE_DEFAULT,
  THREAD_ICON_SIZE_STORAGE_KEY,
} from "./iconSizeSetting";

let size = $state(
  parseThreadIconSize(safeGetItem(THREAD_ICON_SIZE_STORAGE_KEY)),
);

export function getThreadIconSize(): number {
  return size;
}

export function setThreadIconSize(value: number): void {
  size = clampThreadIconSize(value);
  safeSetItem(THREAD_ICON_SIZE_STORAGE_KEY, JSON.stringify(size));
}

export function resetThreadIconSize(): void {
  setThreadIconSize(THREAD_ICON_SIZE_DEFAULT);
}

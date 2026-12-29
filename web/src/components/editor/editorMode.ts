// Which way a person writes: formatted text or Markdown source. One choice
// for every text box, kept in this browser.
import { safeGetItem, safeSetItem } from "../../safeStorage";

export type EditorMode = "rich" | "markdown";

export const EDITOR_MODE_STORAGE_KEY = "RHIZOME_EDITOR_MODE";

export function getEditorMode(): EditorMode {
  return safeGetItem(EDITOR_MODE_STORAGE_KEY) === "markdown"
    ? "markdown"
    : "rich";
}

export function setEditorMode(mode: EditorMode): void {
  safeSetItem(EDITOR_MODE_STORAGE_KEY, mode);
}

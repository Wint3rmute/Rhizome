// Who is asking, as the server sees it (proposals 0004 and 0007).
//
// The display name is kept in `localStorage` and sent with every request to
// the server, percent-encoded so any name fits in a header. In folder mode
// the server keeps it in the browser's session (a cookie it sets on the
// first request that changes something) and shows it to everyone else; in
// database mode it only names the guest account the first change creates,
// and the account's name is shown from then on (see ../account). Each tab
// also sends an id of its own, kept in `sessionStorage`: a lock belongs to
// the session plus the tab, so two tabs of one browser hold locks
// separately, and renaming yourself keeps the locks you hold. Every request
// also carries the CSRF header the server demands of changes: another site
// cannot add it, so it cannot act with this browser's cookie.
//
// Storage access goes through `safeStorage` (never raw `localStorage`):
// cross-site iframes with storage blocked must degrade to a fresh guest
// name per call instead of crashing module init.
import {
  safeGetItem,
  safeSessionGetItem,
  safeSessionSetItem,
  safeSetItem,
} from "../safeStorage";
import { generateId } from "../vfs/ids";

/** The `localStorage` key holding the username. */
export const USERNAME_KEY = "rhizome-username";

/** The `sessionStorage` key holding this tab's id. */
export const TAB_ID_KEY = "rhizome-tab";

/** Request header naming the tab the request comes from. */
export const TAB_HEADER = "x-rhizome-tab";

/** Request header carrying the display name, percent-encoded. */
export const NAME_HEADER = "x-rhizome-name";

/** Request header every change must carry (any value will do). */
export const CSRF_HEADER = "x-rhizome-csrf";

// What the server accepts as a tab id.
const TAB_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** The stored username, or null when none was chosen yet. Never throws. */
export function getUsername(): string | null {
  const raw = safeGetItem(USERNAME_KEY)?.trim();
  if (raw === undefined || raw === "") return null;
  return raw;
}

/** The stored username, creating and storing one on first use. Never throws. */
export function getOrCreateUsername(): string {
  const existing = getUsername();
  if (existing !== null) return existing;
  const suffix = Math.random().toString(16).slice(2, 10).padEnd(8, "0");
  const fresh = `guest-${suffix}`;
  safeSetItem(USERNAME_KEY, fresh);
  return fresh;
}

/**
 * Renames the stored username (trimmed; blank is refused with null).
 * Returns the stored name, or null when the name was blank. Never throws.
 */
export function setUsername(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "") return null;
  safeSetItem(USERNAME_KEY, trimmed);
  return trimmed;
}

// The id of this tab when `sessionStorage` is unavailable: it then lasts as
// long as the page.
let pageTabId: string | null = null;

/**
 * This tab's id. Kept in `sessionStorage`, so a reload keeps it (and the
 * locks the tab holds) while every other tab gets its own. Never throws.
 */
export function getTabId(): string {
  const stored = safeSessionGetItem(TAB_ID_KEY);
  if (stored !== null && TAB_ID_PATTERN.test(stored)) return stored;
  pageTabId ??= generateId();
  safeSessionSetItem(TAB_ID_KEY, pageTabId);
  return pageTabId;
}

/**
 * The headers that tell the server who is asking (this tab and its name)
 * and that the request comes from the app (the CSRF header).
 */
export function identityHeaders(): Record<string, string> {
  return {
    [TAB_HEADER]: getTabId(),
    [NAME_HEADER]: encodeURIComponent(getOrCreateUsername()),
    [CSRF_HEADER]: "1",
  };
}

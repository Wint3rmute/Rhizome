// The Vitest setup has no DOM environment, so `localStorage` is absent and
// `safeStorage` degrades to missing/null — exactly the storage-blocked case
// the identity helper must survive.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CSRF_HEADER,
  NAME_HEADER,
  TAB_HEADER,
  TAB_ID_KEY,
  USERNAME_KEY,
  getOrCreateUsername,
  getTabId,
  getUsername,
  identityHeaders,
  setUsername,
} from "./identity";
import { safeGetItem } from "../safeStorage";

/** A plain in-memory `Storage`, for the cases that need persistence. */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

describe("collab identity", () => {
  it("reports no username when storage is unavailable", () => {
    expect(safeGetItem(USERNAME_KEY)).toBeNull();
    expect(getUsername()).toBeNull();
  });

  it("mints a guest username that never throws", () => {
    const first = getOrCreateUsername();
    const second = getOrCreateUsername();
    expect(first).toMatch(/^guest-[0-9a-f]{8}$/);
    // Without persistence every call mints a fresh one instead of crashing.
    expect(second).toMatch(/^guest-[0-9a-f]{8}$/);
  });

  it("renames with trimming and refuses blanks", () => {
    expect(setUsername("  bob  ")).toBe("bob");
    expect(setUsername("   ")).toBeNull();
    expect(setUsername("")).toBeNull();
  });
});

describe("tab identity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps one tab id for the page even without storage", () => {
    const id = getTabId();
    // What the server accepts: 1–64 letters, digits, `_` or `-`.
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(getTabId()).toBe(id);
  });

  it("keeps the tab id in sessionStorage, so a reload keeps it", () => {
    const session = memoryStorage();
    vi.stubGlobal("sessionStorage", session);
    const id = getTabId();
    expect(session.getItem(TAB_ID_KEY)).toBe(id);
    session.setItem(TAB_ID_KEY, "restored-tab");
    expect(getTabId()).toBe("restored-tab");
    // Anything the server would refuse is replaced.
    session.setItem(TAB_ID_KEY, "bad tab!");
    expect(getTabId()).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(getTabId()).not.toBe("bad tab!");
  });

  it("sends the tab, the percent-encoded display name and the CSRF header", () => {
    vi.stubGlobal("localStorage", memoryStorage());
    vi.stubGlobal("sessionStorage", memoryStorage());
    setUsername("Mateusz Ł 🚀");
    const headers = identityHeaders();
    expect(headers[TAB_HEADER]).toBe(getTabId());
    expect(headers[NAME_HEADER]).toBe("Mateusz%20%C5%81%20%F0%9F%9A%80");
    expect(decodeURIComponent(headers[NAME_HEADER] ?? "")).toBe("Mateusz Ł 🚀");
    expect(headers[CSRF_HEADER]).toBe("1");
  });
});

// True from `pagehide` until the page is shown again (bfcache restore). A
// write started in that window is the document's last act: the browser
// cancels ordinary fetches when it unloads, and a follow-up request chained
// on a response can never run. The stores (./vfsStore, ./serverStore) read
// it to skip what an unloading page could never finish.
let unloading = false;
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    unloading = true;
  });
  window.addEventListener("pageshow", () => {
    unloading = false;
  });
}

/** Whether the page is being unloaded right now. */
export function isUnloading(): boolean {
  return unloading;
}

// Bodies above this cannot ride a `keepalive` fetch (the browser caps the
// in-flight keepalive payload at 64 KiB).
export const KEEPALIVE_LIMIT_BYTES = 60_000;

import { SvelteMap } from "svelte/reactivity";

export type ToastLevel = "info" | "warning" | "error" | "success";

export interface Toast {
  id: number;
  message: string;
  level: ToastLevel;
}

const DEFAULT_TIMEOUT_MS = 5_000;

/** The design system's Toast: at most this many show at once. */
export const MAX_TOASTS = 3;

/** Levels that report something to act on: they stay until dismissed. */
const STICKY_LEVELS: ReadonlySet<ToastLevel> = new Set(["warning", "error"]);

export class ToastState {
  toasts = $state<Toast[]>([]);
  #nextId = 0;
  #timeouts = new SvelteMap<number, ReturnType<typeof setTimeout>>();

  /**
   * Show a toast. Info and success toasts dismiss themselves after
   * `timeoutMs`; warnings and errors stay until dismissed. Past
   * {@link MAX_TOASTS}, the oldest toast makes room for the new one.
   */
  show(
    message: string,
    level: ToastLevel = "info",
    timeoutMs = DEFAULT_TIMEOUT_MS,
  ): number {
    const id = this.#nextId;
    this.#nextId += 1;
    this.toasts.push({ id, message, level });

    while (this.toasts.length > MAX_TOASTS) {
      const oldest = this.toasts[0];
      if (oldest === undefined) break;
      this.dismiss(oldest.id);
    }

    if (!STICKY_LEVELS.has(level)) {
      const timeout = setTimeout(() => {
        this.dismiss(id);
      }, timeoutMs);
      this.#timeouts.set(id, timeout);
    }

    return id;
  }

  dismiss(id: number): void {
    const index = this.toasts.findIndex((toast) => toast.id === id);
    if (index !== -1) this.toasts.splice(index, 1);

    const timeout = this.#timeouts.get(id);
    if (timeout !== undefined) {
      clearTimeout(timeout);
      this.#timeouts.delete(id);
    }
  }
}

export const toastState = new ToastState();

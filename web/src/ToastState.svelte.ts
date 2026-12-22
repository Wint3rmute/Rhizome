import { SvelteMap } from "svelte/reactivity";

export type ToastLevel = "info" | "warning" | "error" | "success";

export interface Toast {
  id: number;
  message: string;
  level: ToastLevel;
  action?: ToastAction;
}

/** Something to do about what a toast says, as a button on it. */
export interface ToastAction {
  label: string;
  /** Does it; the toast goes once this resolves to true. */
  run: () => Promise<boolean>;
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
   * {@link MAX_TOASTS}, the oldest toast makes room for the new one. One
   * with an `action` stays whatever its level, until dismissed or acted on.
   */
  show(
    message: string,
    level: ToastLevel = "info",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    action?: ToastAction,
  ): number {
    const id = this.#nextId;
    this.#nextId += 1;
    this.toasts.push({ id, message, level, ...(action && { action }) });

    while (this.toasts.length > MAX_TOASTS) {
      const oldest = this.toasts.find((toast) => toast.action === undefined);
      if (oldest === undefined) break;
      this.dismiss(oldest.id);
    }

    if (action === undefined && !STICKY_LEVELS.has(level)) {
      const timeout = setTimeout(() => {
        this.dismiss(id);
      }, timeoutMs);
      this.#timeouts.set(id, timeout);
    }

    return id;
  }

  /** Runs the action of a toast, which goes once that is done. */
  async act(id: number): Promise<void> {
    const action = this.toasts.find((toast) => toast.id === id)?.action;
    if ((await action?.run()) === true) this.dismiss(id);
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

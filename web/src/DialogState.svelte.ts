// In-app replacements for the browser's `prompt()` and `confirm()`: one
// request at a time, shown by DialogHost (mounted once in the root layout)
// in the shared Modal, and answered through a promise. Unlike the native
// dialogs they follow the design system, do not block the page, and can be
// driven by tests like any other dialog.

export interface ConfirmRequest {
  kind: "confirm";
  title: string;
  message: string;
  confirmLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}

export interface PromptRequest {
  kind: "prompt";
  title: string;
  label: string;
  initial: string;
  confirmLabel: string;
  resolve: (value: string | null) => void;
}

export type DialogRequest = ConfirmRequest | PromptRequest;

export class DialogState {
  current = $state<DialogRequest | null>(null);

  /** Ask a yes/no question. Resolves `true` on confirm, `false` on cancel. */
  confirm(options: {
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
  }): Promise<boolean> {
    this.#cancelCurrent();
    return new Promise((resolve) => {
      this.current = {
        kind: "confirm",
        danger: false,
        ...options,
        resolve,
      };
    });
  }

  /** Ask for one line of text. Resolves the text, or `null` on cancel. */
  prompt(options: {
    title: string;
    label: string;
    initial?: string;
    confirmLabel?: string;
  }): Promise<string | null> {
    this.#cancelCurrent();
    return new Promise((resolve) => {
      this.current = {
        kind: "prompt",
        initial: "",
        confirmLabel: "OK",
        ...options,
        resolve,
      };
    });
  }

  /** Answer the open dialog (DialogHost calls this). */
  answer(value: boolean | string | null): void {
    const request = this.current;
    if (request === null) return;
    this.current = null;
    if (request.kind === "confirm") request.resolve(value === true);
    else request.resolve(typeof value === "string" ? value : null);
  }

  #cancelCurrent(): void {
    if (this.current !== null) this.answer(null);
  }
}

export const dialogState = new DialogState();

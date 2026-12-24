// In-app replacements for the browser's `prompt()` and `confirm()`: one
// request at a time, shown by DialogHost (mounted once in the root layout)
// in the shared Modal, and answered through a promise. Unlike the native
// dialogs they follow the design system, do not block the page, and can be
// driven by tests like any other dialog.

import type { Visibility } from "./vfs/types";

/** A list shown under a confirm's message, e.g. what a delete leaves
 * behind. */
export interface ConfirmDetails {
  heading: string;
  items: string[];
}

export interface ConfirmRequest {
  kind: "confirm";
  title: string;
  message: string;
  details?: ConfirmDetails | undefined;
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

export interface PromptChoice {
  value: string;
  label: string;
}

/** The answer to a prompt that also asks to pick one of its choices, and
 * who may see what it makes when it offers that. */
export interface PromptChoiceAnswer {
  text: string;
  choice: string;
  visibility?: Visibility | undefined;
}

export interface ChoicePromptRequest {
  kind: "choice-prompt";
  title: string;
  label: string;
  initial: string;
  choiceLabel: string;
  choices: PromptChoice[];
  initialChoice: string;
  initialVisibility?: Visibility | undefined;
  confirmLabel: string;
  resolve: (value: PromptChoiceAnswer | null) => void;
}

export type DialogRequest =
  ConfirmRequest | PromptRequest | ChoicePromptRequest;

export class DialogState {
  current = $state<DialogRequest | null>(null);

  /** Ask a yes/no question. Resolves `true` on confirm, `false` on cancel. */
  confirm(options: {
    title: string;
    message: string;
    details?: ConfirmDetails | undefined;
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

  /**
   * Ask for one line of text and one of `choices` (e.g. a project name and
   * its namespace), and with `initialVisibility` for a visibility, which
   * starts at that. Resolves them all, or `null` on cancel.
   */
  promptChoice(options: {
    title: string;
    label: string;
    initial?: string;
    choiceLabel: string;
    choices: PromptChoice[];
    initialChoice?: string;
    initialVisibility?: Visibility;
    confirmLabel?: string;
  }): Promise<PromptChoiceAnswer | null> {
    this.#cancelCurrent();
    return new Promise((resolve) => {
      this.current = {
        kind: "choice-prompt",
        title: options.title,
        label: options.label,
        initial: options.initial ?? "",
        choiceLabel: options.choiceLabel,
        choices: options.choices,
        initialChoice: options.initialChoice ?? options.choices[0]?.value ?? "",
        initialVisibility: options.initialVisibility,
        confirmLabel: options.confirmLabel ?? "OK",
        resolve,
      };
    });
  }

  /** Answer the open dialog (DialogHost calls this). */
  answer(value: boolean | string | PromptChoiceAnswer | null): void {
    const request = this.current;
    if (request === null) return;
    this.current = null;
    if (request.kind === "confirm") request.resolve(value === true);
    else if (request.kind === "prompt")
      request.resolve(typeof value === "string" ? value : null);
    else
      request.resolve(
        typeof value === "object" && value !== null ? value : null,
      );
  }

  #cancelCurrent(): void {
    if (this.current !== null) this.answer(null);
  }
}

export const dialogState = new DialogState();

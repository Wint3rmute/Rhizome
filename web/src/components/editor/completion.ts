// Completing a name while writing, such as an @mention. Both editor modes
// work on the same terms: the text before the caret in, a replacement for
// its tail out.

/** One suggestion in the list under the text box. */
export interface CompletionItem {
  /** Put in place of what was typed, trigger included. */
  insert: string;
  detail?: string;
}

/** A kind of name that can be completed. */
export interface Completion {
  /** Accessible name of the list. */
  label: string;
  /** What is being typed at the end of `before`, or null. */
  match: (before: string) => { query: string; start: number } | null;
  search: (query: string) => Promise<CompletionItem[]>;
}

/** What the completion needs of a text box, in either mode. */
export interface TextField {
  focus: () => void;
  /** The caret's line or paragraph up to the caret; null where names mean
   * nothing (code) or with text selected. */
  textBefore: () => string | null;
  /** Replaces the `length` characters before the caret. */
  replaceBefore: (length: number, insert: string) => void;
}

// What someone is writing in a comment box, apart from the box: it outlives a
// popup or sidebar that closes while the comment is on its way.

export class CommentDraft {
  text: string = $state("");
  /** The comment on its way, no longer part of `text`. */
  sending: string | null = $state(null);
  /** Why the last one was not sent, if it was not. */
  failure: string | null = $state(null);

  constructor(text = "") {
    this.text = text;
  }

  /**
   * Sends the text with `send`, one comment at a time, and says whether it
   * went out. If it did not, it is back in `text`, before anything written
   * since.
   */
  async submit(send: (body: string) => Promise<void>): Promise<boolean> {
    const body = this.text.trim();
    if (body === "" || this.sending !== null) return false;
    this.sending = body;
    this.text = "";
    this.failure = null;
    try {
      await send(body);
      return true;
    } catch (error) {
      this.failure = error instanceof Error ? error.message : String(error);
      this.text = this.text.trim() === "" ? body : `${body}\n\n${this.text}`;
      return false;
    } finally {
      this.sending = null;
    }
  }
}

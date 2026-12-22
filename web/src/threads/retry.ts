// Tries a failed read again a few times, waiting longer each time. It gives
// up after that: the next change the live state tells of starts over.

/** How long to wait before each new try. */
export const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 16_000] as const;

export class Retry {
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Runs `again` after the next delay, unless every try is used up. */
  schedule(again: () => void): void {
    this.cancel();
    const delay = RETRY_DELAYS_MS[this.tries];
    if (delay === undefined) return;
    this.tries += 1;
    this.timer = setTimeout(() => {
      this.timer = null;
      again();
    }, delay);
  }

  /** Drops the waiting try; the tries used so far still count. */
  cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Drops the waiting try and starts counting anew. */
  reset(): void {
    this.cancel();
    this.tries = 0;
  }
}

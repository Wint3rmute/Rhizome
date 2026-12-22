// The signed-in account's inbox, as the bell in the navbar shows it. The live
// socket only tells how many notifications are unread (`follow`); the list is
// read again when that differs from what is shown.
//
// Answers can come out of order: only the read that started last counts, and
// none that started before something was marked read.
import type { InboxNotification, ThreadsClient } from "./threads";
import { Retry } from "./retry";

const PAGE = 20;

export class Inbox {
  notifications: InboxNotification[] = $state([]);
  unread = $state(0);
  /** Where the next page starts, or `null` on the last one. */
  next: number | null = $state(null);
  /** Whether the inbox has been read. */
  loaded = $state(false);
  /** Whether the last read failed. */
  failed = $state(false);

  /** The unread count the live state told last. */
  private told: number | null = null;
  /** Counts reads, so an older one never replaces a newer one's result. */
  private reads = 0;
  private reading = false;
  private marks = 0;
  private paging = false;
  private disposed = false;
  private readonly retry = new Retry();

  constructor(private readonly client: ThreadsClient) {}

  /** Reads the newest page. Never throws: a failed read is tried again. */
  async load(): Promise<void> {
    if (this.disposed) return;
    this.retry.cancel();
    this.reads += 1;
    const read = this.reads;
    const told = this.told;
    this.reading = true;
    try {
      const inbox = await this.client.inbox({ limit: PAGE });
      if (read !== this.reads) return;
      this.notifications = inbox.notifications;
      this.unread = inbox.unread;
      this.next = inbox.next;
      this.loaded = true;
      this.failed = false;
      this.retry.reset();
    } catch {
      if (read !== this.reads) return;
      this.failed = true;
      this.retry.schedule(() => void this.load());
    }
    this.reading = false;
    // The count moved while this read was on its way.
    if (!this.failed && this.told !== told) this.follow(this.told);
  }

  /** The live state says `told` are unread. */
  follow(told: number | null): void {
    this.told = told;
    if (told === null || this.reading) return;
    if (this.loaded && !this.failed && told === this.unread) return;
    this.retry.reset();
    void this.load();
  }

  /** Adds the next page to the list. */
  async more(): Promise<void> {
    if (this.next === null || this.paging) return;
    const read = this.reads;
    this.paging = true;
    try {
      const inbox = await this.client.inbox({ before: this.next, limit: PAGE });
      // The list was read again meanwhile, so this page may not follow it.
      if (read !== this.reads) return;
      this.notifications = [...this.notifications, ...inbox.notifications];
      this.next = inbox.next;
    } catch {
      // Keep what is shown.
    } finally {
      this.paging = false;
    }
  }

  /** Marks notifications `ids` read, or all of them. Never throws. */
  async markRead(ids?: number[]): Promise<void> {
    this.marks += 1;
    const mark = this.marks;
    const show = (): void => {
      this.notifications = this.notifications.map((n) =>
        ids === undefined || ids.includes(n.id) ? { ...n, read: true } : n,
      );
    };
    // One that is opened reads as read at once.
    if (ids !== undefined) show();
    try {
      const unread = await this.client.markRead(ids);
      show();
      if (mark === this.marks) this.unread = unread;
      // A read still on its way may not know of the mark.
      if (this.reading) void this.load();
    } catch {
      // Show what the server has.
      void this.load();
    }
  }

  /** Stops reading; answers still on their way are dropped. */
  dispose(): void {
    this.disposed = true;
    this.reads += 1;
    this.retry.cancel();
  }
}

// The open project's threads, shared by Modeling and the Threads
// page (proposal 0007, task 0007.7). Loaded once per project and re-read when
// the live state says a thread changed (`projectLock.threadsCursor`); every
// change made here updates the list straight from the server's answer.
//
// Answers can come out of order: only the read that started last counts, and
// the cursor only moves once its threads are here, so that a failed read is
// tried again.
import { untrack } from "svelte";
import { CommentDraft } from "./commentDraft.svelte";
import { Retry } from "./retry";
import {
  ThreadsClient,
  type Anchor,
  type NewThread,
  type Thread,
} from "./threads";

export class ProjectThreads {
  /** The project the list is for. */
  projectId: string | null = $state(null);
  threads: Thread[] = $state([]);
  /** Whether the list has been read for `projectId`. */
  loaded = $state(false);
  /** Why the last read or change failed, if it did. */
  error: string | null = $state(null);
  /** The cursor the list was last read at. */
  private cursor: number | null = null;
  /** The last read failed, so the list is older than it should be. */
  private stale = false;
  /** Counts reads, so an older one never replaces a newer one's result. */
  private reads = 0;
  /** The read on its way, if any. */
  private reading: { cursor: number | null; done: Promise<void> } | null = null;
  /** Counts the changes made here. */
  private changes = 0;
  /** The unsent reply to each thread, shared by its pin and the sidebar. */
  private drafts: Partial<Record<number, CommentDraft>> = {};
  private readonly retry = new Retry();
  private readonly client: ThreadsClient;

  constructor(client: ThreadsClient = new ThreadsClient()) {
    this.client = client;
  }

  /** Clears the list so a story or test can seed it directly. */
  reset(): void {
    this.open(null);
  }

  private open(projectId: string | null): void {
    this.projectId = projectId;
    this.threads = [];
    this.loaded = false;
    this.error = null;
    this.cursor = null;
    this.stale = false;
    this.reads += 1;
    this.reading = null;
    this.drafts = {};
    this.retry.reset();
  }

  /** The reply being written to `thread`, kept while the project is open. */
  draft(thread: number): CommentDraft {
    return (this.drafts[thread] ??= new CommentDraft());
  }

  /** Makes `draft` the reply being written to `thread`. */
  keepDraft(thread: number, draft: CommentDraft): void {
    this.drafts[thread] = draft;
  }

  /**
   * Reads `projectId`'s threads when they are not loaded yet, `cursor` moved
   * since, or the last read failed. Never throws: a failure lands in `error`
   * and is tried again a few times.
   */
  load(projectId: string, cursor: number | null = null): Promise<void> {
    // Untracked: an effect that calls this must not run again on the result.
    return untrack(() => {
      if (projectId !== this.projectId) this.open(projectId);
      else if (this.reading?.cursor === cursor) return this.reading.done;
      else if (
        this.reading === null &&
        this.loaded &&
        !this.stale &&
        cursor === this.cursor
      )
        return Promise.resolve();
      this.retry.reset();
      return this.startRead(projectId, cursor);
    });
  }

  private startRead(projectId: string, cursor: number | null): Promise<void> {
    this.retry.cancel();
    this.reads += 1;
    const done = this.read(projectId, cursor, this.reads);
    this.reading = { cursor, done };
    return done;
  }

  private async read(
    projectId: string,
    cursor: number | null,
    read: number,
  ): Promise<void> {
    try {
      let threads: Thread[];
      let changes: number;
      do {
        // A change made here meanwhile may be missing from the answer.
        changes = this.changes;
        threads = await this.client.threads(projectId);
        if (read !== this.reads) return;
      } while (changes !== this.changes);
      this.threads = threads;
      this.cursor = cursor;
      this.stale = false;
      this.error = null;
      this.retry.reset();
    } catch (error) {
      if (read !== this.reads) return;
      this.error = error instanceof Error ? error.message : String(error);
      this.stale = true;
      this.retry.schedule(() => void this.startRead(projectId, cursor));
    }
    this.loaded = true;
    this.reading = null;
  }

  /** Puts `thread` in the list, replacing its older copy. */
  private upsert(thread: Thread): Thread {
    this.changes += 1;
    const index = this.threads.findIndex((t) => t.id === thread.id);
    this.threads =
      index === -1
        ? [...this.threads, thread]
        : this.threads.map((t) => (t.id === thread.id ? thread : t));
    return thread;
  }

  /** Runs `change` against the open project and keeps its answer. */
  private async change(
    change: (projectId: string) => Promise<Thread>,
  ): Promise<Thread> {
    const projectId = this.projectId;
    if (projectId === null) throw new Error("No project is open");
    const thread = await change(projectId);
    this.error = null;
    return this.projectId === projectId ? this.upsert(thread) : thread;
  }

  /** Starts a thread on `view` at `anchor`. */
  start(view: string, anchor: Anchor, body: string): Promise<Thread> {
    const thread: NewThread = { view, anchor, body };
    return this.change((id) => this.client.create(id, thread));
  }

  reply(thread: number, body: string): Promise<Thread> {
    return this.change((id) => this.client.reply(id, thread, body));
  }

  move(thread: number, anchor: Anchor): Promise<Thread> {
    return this.change((id) => this.client.move(id, thread, anchor));
  }

  resolve(thread: number, resolved: boolean): Promise<Thread> {
    return this.change((id) => this.client.resolve(id, thread, resolved));
  }

  edit(comment: number, body: string): Promise<Thread> {
    return this.change((id) => this.client.edit(id, comment, body));
  }

  remove(comment: number): Promise<Thread> {
    return this.change((id) => this.client.remove(id, comment));
  }
}

/** The open project's threads. */
export const projectThreads = new ProjectThreads();

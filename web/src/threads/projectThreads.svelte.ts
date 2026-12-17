// The open project's threads, shared by Modeling, Explore and the Threads
// page (proposal 0007, task 0007.7). Loaded once per project and re-read when
// the polled state says a thread changed (`projectLock.threadsCursor`); every
// change made here updates the list straight from the server's answer.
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
  private readonly client: ThreadsClient;

  constructor(client: ThreadsClient = new ThreadsClient()) {
    this.client = client;
  }

  /** Clears the list so a story or test can seed it directly. */
  reset(): void {
    this.projectId = null;
    this.threads = [];
    this.loaded = false;
    this.error = null;
    this.cursor = null;
  }

  /**
   * Reads `projectId`'s threads when they are not loaded yet or `cursor`
   * moved since. Never throws: a failure lands in `error`.
   */
  async load(projectId: string, cursor: number | null = null): Promise<void> {
    if (projectId !== this.projectId) {
      this.projectId = projectId;
      this.threads = [];
      this.loaded = false;
      this.cursor = null;
    } else if (this.loaded && cursor === this.cursor) {
      return;
    }
    this.cursor = cursor;
    try {
      const threads = await this.client.threads(projectId);
      if (this.projectId !== projectId) return;
      this.threads = threads;
      this.loaded = true;
      this.error = null;
    } catch (error) {
      if (this.projectId !== projectId) return;
      this.error = error instanceof Error ? error.message : String(error);
      this.loaded = true;
    }
  }

  /** Puts `thread` in the list, replacing its older copy. */
  private upsert(thread: Thread): Thread {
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

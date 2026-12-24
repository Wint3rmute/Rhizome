// What a page showing a view's threads keeps (Modeling): whether
// pins show, the open thread, and a new thread being written. Each page makes
// one over the project's threads (`store`, the shared `projectThreads`
// unless a story or test passes its own), which the page hands to what it draws.
import { getAccount, hasAccounts } from "../account/accountState.svelte";
import { projectLock } from "../collab/projectLock.svelte";
import { projectPin } from "../history/pin.svelte";
import { CommentDraft } from "./commentDraft.svelte";
import { anchorAt, type Anchor, type Thread } from "./threads";
import { projectThreads, type ProjectThreads } from "./projectThreads.svelte";

/** What a click on the view landed on, from ThreadPinsLayer. */
export interface PlacedHit {
  at: { x: number; y: number };
  node: {
    key: string;
    box: { x: number; y: number; width: number; height: number };
  } | null;
  connection: string | null;
}

/** The id of a thread nobody has commented on yet. The server counts from 1. */
export const NEW_THREAD = 0;

/** A thread placed on a view, on the server once its first comment is sent. */
interface PendingThread {
  projectId: string | null;
  view: string;
  anchor: Anchor;
  draft: CommentDraft;
}

/** What the pin of a thread without comments shows and does. */
export interface NewThread {
  thread: Thread;
  draft: CommentDraft;
  start: (body: string) => Promise<void>;
  discard: () => void;
  /** Its popup closed. */
  closed: () => void;
}

export class ThreadsUi {
  /** The open project's threads: the one store everything here uses. */
  readonly store: ProjectThreads;
  visible = $state(true);
  sidebar = $state(false);
  showResolved = $state(false);
  previewId: number | null = $state(null);
  selectedId: number | null = $state(null);
  private pending: PendingThread | null = $state.raw(null);
  /** The thread that the last new one became. Its pin and popup stay. */
  startedId: number | null = $state(null);

  constructor(store: ProjectThreads = projectThreads) {
    this.store = store;
  }

  /** Whether this instance has threads at all (database mode). */
  get available(): boolean {
    return hasAccounts();
  }

  /** The signed-in account's handle. */
  get me(): string | null {
    return getAccount()?.handle ?? null;
  }

  /**
   * Whether the visitor may comment: signed in, not on a past state, and
   * not a guest unless the project gave them a role.
   */
  get canComment(): boolean {
    const account = getAccount();
    if (account === null || projectPin.pin !== null) return false;
    const role = projectLock.role;
    return !account.isGuest || role === "editor" || role === "owner";
  }

  get owns(): boolean {
    return projectLock.role === "owner";
  }

  /** Reads the project's threads when shown, again when the live state says so. */
  sync(projectId: string | null): void {
    if (this.pending && this.pending.projectId !== projectId)
      this.pending = null;
    if (
      (!this.visible && !this.sidebar) ||
      projectId === null ||
      !this.available
    )
      return;
    void this.store.load(projectId, projectLock.threadsCursor);
  }

  /**
   * Puts a new thread on `view` (over `system`) with its popup open. One not
   * sent yet moves here with its text, unless it is on its way.
   */
  place(hit: PlacedHit, system: string, view: string): void {
    if (this.pending === null || this.pending.draft.sending === null) {
      this.startedId = null;
      this.pending = {
        projectId: this.store.projectId,
        view,
        anchor: anchorAt(
          hit.at,
          hit.node !== null
            ? { kind: "node", key: hit.node.key, box: hit.node.box }
            : hit.connection !== null && system !== ""
              ? { kind: "connection", system, connection: hit.connection }
              : null,
        ),
        draft: this.pending?.draft ?? new CommentDraft(),
      };
    }
    this.preview(NEW_THREAD);
  }

  /** The new thread on `view`, if one is being written there. */
  newThread(view: string): NewThread | null {
    const pending = this.pending;
    const account = getAccount();
    if (pending?.view !== view || account === null || !this.canComment)
      return null;
    const { anchor, draft } = pending;
    const discard = () => {
      if (this.pending === pending) this.pending = null;
    };
    return {
      thread: {
        id: NEW_THREAD,
        view,
        anchor,
        outdated: false,
        revision: 0,
        author: account,
        createdAt: "",
        resolvedAt: null,
        resolvedBy: null,
        comments: [],
      },
      draft,
      start: async (body) => {
        const { id } = await this.store.start(view, anchor, body);
        // Anything written since is the start of a reply.
        this.store.keepDraft(id, draft);
        if (this.pending !== pending) return;
        this.pending = null;
        this.startedId = id;
      },
      discard,
      closed: () => {
        if (draft.sending === null && draft.text.trim() === "") discard();
      },
    };
  }

  preview(id: number): void {
    this.visible = true;
    this.previewId = id;
  }

  /** Open a specific thread from its pin. */
  open(id: number): void {
    this.visible = true;
    this.sidebar = true;
    this.selectedId = id;
  }

  toggleSidebar(): void {
    if (this.sidebar) this.closeSidebar();
    else this.sidebar = true;
  }

  /** Hide pins independently of the discussion list. */
  hidePins(): void {
    this.visible = false;
    this.previewId = null;
  }

  hide(): void {
    this.hidePins();
    this.closeSidebar();
  }

  closeSidebar(): void {
    this.sidebar = false;
    this.selectedId = null;
  }
}

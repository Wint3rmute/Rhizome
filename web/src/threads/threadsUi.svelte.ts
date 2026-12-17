// What a page showing a view's threads keeps (Modeling and Explore): whether
// pins show, the open thread, and a new thread being placed. Each page makes
// one; the threads themselves are the shared `projectThreads`.
import { getAccount, hasAccounts } from "../account/accountState.svelte";
import { projectLock } from "../collab/projectLock.svelte";
import { projectPin } from "../history/pin.svelte";
import { anchorAt, type Anchor } from "./threads";
import { projectThreads } from "./projectThreads.svelte";

/** What a click on the view landed on, from ThreadPinsLayer. */
export interface PlacedHit {
  at: { x: number; y: number };
  node: {
    key: string;
    box: { x: number; y: number; width: number; height: number };
  } | null;
  connection: string | null;
}

/** The label of the view at `path` (`sub/drone.hcl` → `drone`). */
export function viewLabelOf(path: string | null): string | null {
  if (path === null) return null;
  const name = path.split("/").pop() ?? path;
  return name.endsWith(".hcl") ? name.slice(0, -4) : name;
}

export class ThreadsUi {
  visible = $state(true);
  sidebar = $state(false);
  showResolved = $state(false);
  previewId: number | null = $state(null);
  selectedId: number | null = $state(null);
  pending: Anchor | null = $state(null);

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

  /** Reads the project's threads when shown, again when the poll says so. */
  sync(projectId: string | null): void {
    if (
      (!this.visible && !this.sidebar && !this.pending) ||
      projectId === null ||
      !this.available
    )
      return;
    void projectThreads.load(projectId, projectLock.threadsCursor);
  }

  /** Uses a right-click on a view over `system` as the new thread's spot. */
  place(hit: PlacedHit, system: string): void {
    this.pending = anchorAt(
      hit.at,
      hit.node !== null
        ? { kind: "node", key: hit.node.key, box: hit.node.box }
        : hit.connection !== null && system !== ""
          ? { kind: "connection", system, connection: hit.connection }
          : null,
    );
  }

  preview(id: number): void {
    this.visible = true;
    this.previewId = id;
  }

  /** Open a specific thread from its pin. */
  open(id: number): void {
    this.visible = true;
    this.pending = null;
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
    this.pending = null;
    this.selectedId = null;
  }
}

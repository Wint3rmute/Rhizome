<script lang="ts">
  // The side panel next to a view with its threads shown (Modeling and
  // Explore): the view's threads, open ones first, one of them opened, and
  // starting a new one: "New thread" arms the canvas, the next click there
  // sets `pending`, and the box under it opens the thread.
  import Icon from "../Icon.svelte";
  import { builtin } from "../../iconHelper";
  import { when } from "../../account/activityText";
  import type { SharingClient } from "../../account/sharing";
  import {
    liveComments,
    threadTitle,
    threadsOnView,
    type Anchor,
  } from "../../threads/threads";
  import type { ProjectThreads } from "../../threads/projectThreads.svelte";
  import CommentComposer from "./CommentComposer.svelte";
  import ThreadView from "./ThreadView.svelte";

  interface Props {
    /** The open view's label. */
    view: string;
    store: ProjectThreads;
    /** The signed-in account's handle, or null. */
    me: string | null;
    canComment: boolean;
    owns?: boolean;
    /** The open thread. */
    selectedId?: number | null;
    /** The canvas takes the next click as a new thread's spot. */
    placing?: boolean;
    /** Where the new thread goes, once clicked. */
    pending?: Anchor | null;
    /** A link to the view at a thread's starting revision. */
    thenHref?: ((revision: number) => string) | undefined;
    onClose?: (() => void) | undefined;
    sharing?: SharingClient;
  }

  let {
    view,
    store,
    me,
    canComment,
    owns = false,
    selectedId = $bindable(null),
    placing = $bindable(false),
    pending = $bindable(null),
    thenHref,
    onClose,
    sharing,
  }: Props = $props();

  let showResolved = $state(false);
  let onView = $derived(threadsOnView(store.threads, view));
  let open = $derived(onView.filter((thread) => thread.resolvedAt === null));
  let listed = $derived(showResolved ? onView : open);
  let selected = $derived(
    store.threads.find((thread) => thread.id === selectedId) ?? null,
  );
  let resolvedCount = $derived(onView.length - open.length);

  function startPlacing(): void {
    selectedId = null;
    pending = null;
    placing = true;
  }

  function cancelNew(): void {
    placing = false;
    pending = null;
  }
</script>

<aside
  class="flex h-full w-80 shrink-0 flex-col border-l border-line bg-base-100"
  aria-label="Threads"
  data-testid="threads-panel"
>
  <header class="flex items-center gap-2 border-b border-line px-3 py-2">
    <Icon icon={builtin("messages-square")} class="h-4 w-4" />
    <h2 class="flex-1 text-sm font-semibold">
      Threads <span class="font-normal text-base-content/60">
        {open.length}
      </span>
    </h2>
    {#if canComment}
      <button
        class="btn btn-primary btn-xs"
        data-testid="new-thread"
        disabled={placing}
        onclick={startPlacing}
      >
        <Icon icon={builtin("message-square-plus")} class="h-3.5 w-3.5" />
        New thread
      </button>
    {/if}
    {#if onClose}
      <button
        class="btn btn-ghost btn-xs btn-square"
        aria-label="Close threads sidebar"
        onclick={onClose}
      >
        <Icon icon={builtin("x")} class="h-4 w-4" />
      </button>
    {/if}
  </header>

  <div class="flex-1 overflow-y-auto p-3">
    {#if store.error !== null}
      <div role="alert" class="alert alert-error alert-soft mb-3 text-sm">
        {store.error}
      </div>
    {/if}

    {#if placing && pending === null}
      <div
        class="alert alert-info alert-soft text-sm"
        data-testid="placing-hint"
      >
        <span>Click a node, a connection or an empty spot on the view.</span>
        <button class="btn btn-ghost btn-xs" onclick={cancelNew}>Cancel</button>
      </div>
    {:else if pending !== null}
      <div class="flex flex-col gap-2" data-testid="new-thread-form">
        <p class="text-xs text-base-content/60">
          {pending.kind === "node"
            ? `On ${pending.node}`
            : pending.kind === "connection"
              ? `On the connection ${pending.connection}`
              : "On the view"}
        </p>
        <CommentComposer
          submitLabel="Start thread"
          placeholder="What do you want to discuss? @mention people or groups"
          autofocus
          {...sharing !== undefined && { sharing }}
          onCancel={cancelNew}
          onSubmit={async (body) => {
            const anchor = pending;
            if (anchor === null) return;
            const thread = await store.start(view, anchor, body);
            cancelNew();
            selectedId = thread.id;
          }}
        />
      </div>
    {:else if selected !== null}
      <ThreadView
        thread={selected}
        {me}
        {canComment}
        {owns}
        {...sharing !== undefined && { sharing }}
        thenHref={thenHref?.(selected.revision) ?? null}
        onBack={() => (selectedId = null)}
        onReply={async (body) => {
          await store.reply(selected.id, body);
        }}
        onResolve={async (resolved) => {
          await store.resolve(selected.id, resolved);
        }}
        onEdit={async (comment, body) => {
          await store.edit(comment, body);
        }}
        onDelete={async (comment) => {
          await store.remove(comment);
        }}
      />
    {:else if !store.loaded}
      <p class="text-sm text-base-content/60">Loading threads…</p>
    {:else if listed.length === 0}
      <p class="text-sm text-base-content/60" data-testid="no-threads">
        {onView.length === 0
          ? "No threads on this view yet."
          : "Every thread here is resolved."}
        {#if canComment && onView.length === 0}
          Start one to discuss a node, a connection or a spot with others.
        {/if}
      </p>
    {:else}
      <ul class="flex flex-col divide-y divide-line">
        {#each listed as thread (thread.id)}
          {@const comments = liveComments(thread)}
          <li>
            <button
              class="flex w-full flex-col items-start gap-0.5 py-2 text-left hover:bg-base-200"
              data-testid="thread-row"
              onclick={() => (selectedId = thread.id)}
            >
              <span class="line-clamp-2 text-sm">{threadTitle(thread)}</span>
              <span
                class="flex flex-wrap items-center gap-1 text-xs text-base-content/60"
              >
                {thread.author?.displayName ?? "Someone"} · {when(
                  thread.createdAt,
                )} · {comments.length}
                {comments.length === 1 ? "comment" : "comments"}
                {#if thread.resolvedAt !== null}
                  <span class="badge badge-xs badge-success badge-soft">
                    Resolved
                  </span>
                {/if}
                {#if thread.outdated}
                  <span class="badge badge-xs badge-warning badge-soft">
                    Outdated
                  </span>
                {/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if resolvedCount > 0 && selected === null && pending === null}
    <footer class="border-t border-line px-3 py-2">
      <label class="label cursor-pointer gap-2 text-xs">
        <input
          type="checkbox"
          class="toggle toggle-xs"
          bind:checked={showResolved}
        />
        Show {resolvedCount} resolved
      </label>
    </footer>
  {/if}
</aside>

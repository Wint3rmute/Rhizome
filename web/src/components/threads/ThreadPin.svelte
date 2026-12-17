<script lang="ts">
  import { when } from "../../account/activityText";
  import { builtin } from "../../iconHelper";
  import { threadTitle, type Thread } from "../../threads/threads";
  import { projectThreads } from "../../threads/projectThreads.svelte";
  import Icon from "../Icon.svelte";
  import CommentBody from "./CommentBody.svelte";

  const id = $props.id();
  let {
    thread,
    showResolved,
    count,
    preview,
    onPreview,
    onDismiss,
    selected,
    canComment,
    onManage,
  }: {
    thread: Thread;
    showResolved: boolean;
    count: number;
    preview: boolean;
    onPreview: () => void;
    onDismiss: () => void;
    selected: boolean;
    canComment: boolean;
    onManage: ((id: number) => void) | undefined;
  } = $props();
  let busy = $state(false);
  let failure = $state<string | null>(null);
  let resolved = $derived(thread.resolvedAt !== null);

  async function toggleResolved() {
    busy = true;
    failure = null;
    try {
      await projectThreads.resolve(thread.id, !resolved);
      onDismiss();
    } catch (error) {
      failure =
        error instanceof Error ? error.message : "Could not update thread.";
    } finally {
      busy = false;
    }
  }

  let anchor: HTMLDivElement;
  let panel: HTMLElement;
  $effect(() => {
    if (preview) {
      panel.showPopover();
      onPreview();
    }
  });
  let expanded = $state(false);
  let initials = $derived.by(() => {
    const name =
      thread.author?.displayName.trim() || thread.author?.handle || "?";
    const words = name.split(/\s+/);
    return (
      words.length > 1
        ? [words[0], words.at(-1)].map((w) => Array.from(w ?? "")[0]).join("")
        : Array.from(name).slice(0, 2).join("")
    ).toUpperCase();
  });

  // A top-layer popover stays legible outside the SVG viewport. Track the
  // screen position of the moving SVG anchor only while reading a thread.
  $effect(() => {
    if (!expanded) return;
    let frame: number;
    function follow() {
      const box = anchor.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const left = Math.max(
        8,
        Math.min(x - 48, window.innerWidth - panel.offsetWidth - 8),
      );
      const above = box.top > window.innerHeight - box.bottom;
      const room = above ? box.top : window.innerHeight - box.bottom;
      panel.style.maxHeight = Math.max(100, room - 26) + "px";
      panel.style.left = left + "px";
      panel.style.top =
        (above ? box.top - 18 - panel.offsetHeight : box.bottom + 18) + "px";
      panel.style.setProperty("--joint", x - left - 1 + "px");
      panel.classList.toggle("above", above);
      frame = requestAnimationFrame(follow);
    }
    follow();
    return () => cancelAnimationFrame(frame);
  });
  function stop(event: Event) {
    event.stopPropagation();
  }
  function isolate(node: HTMLElement) {
    const events = ["wheel", "mousedown", "pointerdown"];
    for (const event of events) node.addEventListener(event, stop);
    return () => {
      for (const event of events) node.removeEventListener(event, stop);
    };
  }
</script>

<div class="anchor" bind:this={anchor}>
  {#if !resolved || showResolved}
    <button
      class="marker"
      class:selected={selected || expanded}
      data-testid="thread-pin"
      data-resolved={resolved || undefined}
      data-thread={thread.id}
      data-outdated={thread.outdated || undefined}
      aria-label={`${resolved ? "Resolved thread" : "Thread"} by ${thread.author?.displayName ?? "Someone"}, ${count} comments: ${threadTitle(thread)}`}
      title={threadTitle(thread)}
      popovertarget={id}
      use:isolate
      onclick={stop}
    >
      <span>{initials}</span><small>{count}</small>
    </button>
  {/if}
</div>

<section
  bind:this={panel}
  {id}
  popover="auto"
  data-testid="thread-preview"
  aria-label="Thread discussion"
  ontoggle={() => {
    expanded = panel.matches(":popover-open");
    if (!expanded) onDismiss();
  }}
  use:isolate
>
  {#if expanded}
    <header class="flex items-center gap-2 px-3 py-1 font-mono text-xs">
      <Icon icon={builtin("messages-square")} class="size-4" />
      <span class="min-w-0 flex-1 truncate">
        {thread.anchor.kind === "node"
          ? thread.anchor.node
          : thread.anchor.kind === "connection"
            ? thread.anchor.connection
            : thread.view}
      </span>
      {#if thread.outdated}Outdated{/if}
      {#if resolved}Resolved{/if}
      <button
        class="btn btn-ghost btn-square btn-xs"
        aria-label="Close discussion"
        popovertarget={id}
        popovertargetaction="hide"
      >
        <Icon icon={builtin("x")} class="size-4" />
      </button>
    </header>
    <div class="overflow-auto overscroll-contain">
      {#each thread.comments as comment (comment.id)}
        <article class="px-3 py-2.5">
          <div class="mb-1 flex justify-between gap-2 text-sm">
            <strong class="truncate font-semibold">
              {comment.author?.displayName ?? "Someone"}
            </strong>
            <time class="shrink-0 font-mono text-xs text-base-content/70">
              {when(comment.createdAt)}
            </time>
          </div>
          {#if comment.body === null}<em>Deleted comment</em>{:else}<CommentBody
              body={comment.body}
            />{/if}
        </article>
      {/each}
    </div>
    {#if failure}
      <p role="alert" class="px-3 py-1 text-xs text-error">{failure}</p>
    {/if}
    <footer class="flex justify-end gap-1 px-2 py-1">
      {#if canComment}
        <button
          class="btn btn-ghost btn-xs"
          disabled={busy}
          onclick={toggleResolved}
        >
          <Icon
            icon={builtin(resolved ? "rotate-ccw" : "check")}
            class="size-3"
          />
          {resolved ? "Reopen" : "Resolve"}
        </button>
      {/if}
      <button
        class="btn btn-ghost btn-xs"
        onclick={() => {
          panel.hidePopover();
          onManage?.(thread.id);
        }}
      >
        Open in sidebar <Icon icon={builtin("arrow-right")} class="size-3" />
      </button>
    </footer>
  {/if}
</section>

<style>
  .marker,
  section {
    background: var(--surface);
    color: var(--ink);
    font: 500 14px/20px var(--font-mono);
  }
  .anchor {
    /* Keep both marks in normal flow. WebKit can paint positioned
       foreignObject children at the SVG origin instead of the anchor. */
    margin: 6px;
    width: 36px;
    height: 36px;
  }
  .marker {
    padding: 0;
    display: grid;
    grid-template: 1fr / 1fr;
    place-items: center;
    border: 1px solid currentColor;
    border-radius: 3px;
    cursor: pointer;
    width: 36px;
    height: 36px;
  }

  .marker[data-resolved] {
    border-style: dashed;
    color: var(--muted);
  }
  .marker[data-resolved]:not(.selected) small {
    background: var(--muted);
  }
  .marker[data-outdated] {
    color: var(--color-warning);
  }
  .marker:hover,
  .marker.selected {
    color: var(--accent);
  }
  .marker > * {
    grid-area: 1 / 1;
  }
  small {
    place-self: end;
    margin: 0 -6px -6px 0;
    background: var(--ink);
    color: var(--surface);
    outline: 2px solid var(--bg);
    border-radius: 3px;
    min-width: 17px;
    padding: 0 3px;
    font: 500 11px/17px var(--font-mono);
  }
  .selected small {
    background: var(--accent);
  }
  section {
    cursor: auto;
    text-align: left;
    user-select: text;
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    width: min(316px, 100vw - 16px);
    border: 1px solid var(--line-strong);
    overflow: visible;
    font: 400 14px/20px var(--font-sans);
    transform-origin: var(--joint) top;
  }
  section:popover-open {
    display: flex;
    flex-direction: column;
  }
  section.above {
    transform-origin: var(--joint) bottom;
  }
  section::before {
    content: "";
    position: absolute;
    left: var(--joint);
    width: 1px;
    height: 19px;
    background: var(--accent);
    bottom: 100%;
  }
  section.above::before {
    top: 100%;
    bottom: auto;
  }
  header {
    background: var(--bg);
    border-bottom: 1px solid var(--line-strong);
  }
  article + article,
  footer {
    border-top: 1px solid var(--line);
  }
  @media (prefers-reduced-motion: no-preference) {
    section:popover-open {
      animation: expand 150ms ease-out;
    }
    @keyframes expand {
      from {
        transform: scale(0.88);
        opacity: 0;
      }
    }
  }
</style>

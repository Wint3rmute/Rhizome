<svelte:options namespace="svg" />

<script lang="ts">
  import { tick } from "svelte";
  import { on } from "svelte/events";
  import Outline from "../../routes/projects/[namespace]/[project]/modeling/primitives/Outline.svelte";
  import { HAIRLINE } from "../../routes/projects/[namespace]/[project]/modeling/primitives/stroke";
  import { getThreadIconSize } from "../../threads/iconSize.svelte";
  import { when } from "../../account/activityText";
  import { builtin } from "../../iconHelper";
  import { toastState } from "../../ToastState.svelte";
  import {
    attemptResolve,
    threadTitle,
    type Anchor,
    type Thread,
  } from "../../threads/threads";
  import type { NewThread } from "../../threads/threadsUi.svelte";
  import type { ProjectThreads } from "../../threads/projectThreads.svelte";
  import Icon from "../Icon.svelte";
  import { HOVER_REST_MS } from "../hoverRest";
  import CommentBody from "./CommentBody.svelte";
  import CommentComposer from "./CommentComposer.svelte";

  type Point = { x: number; y: number };
  const id = $props.id();
  let {
    thread,
    store,
    newThread,
    point,
    onDrop,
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
    store: ProjectThreads;
    /** Set while `thread` has no comments: the popup only takes the first. */
    newThread: NewThread | null;
    point: Point;
    onDrop: ((at: Point) => Anchor) | undefined;
    showResolved: boolean;
    count: number;
    preview: boolean;
    onPreview: () => void;
    onDismiss: () => void;
    selected: boolean;
    canComment: boolean;
    onManage: ((id: number) => void) | undefined;
  } = $props();
  let hovered = $state(false);
  let busy = $state(false);
  let failure = $state<string | null>(null);
  let resolved = $derived(thread.resolvedAt !== null);

  async function toggleResolved() {
    busy = true;
    failure = await attemptResolve(!resolved, (next) =>
      store.resolve(thread.id, next),
    );
    busy = false;
    if (failure === null) onDismiss();
  }

  // An unsent reply outlives the popup, which only renders while open.
  const draft = $derived(newThread?.draft ?? store.draft(thread.id));
  let comments: HTMLElement | undefined = $state();
  async function reply(body: string) {
    await store.reply(thread.id, body);
    await tick();
    comments?.scrollTo({ top: comments.scrollHeight });
  }

  const radius = $derived(getThreadIconSize() / 2);
  // The artwork is drawn at a diameter of 36 units, independent of the preference default.
  const scale = $derived(getThreadIconSize() / 36);
  let badgeWidth = $derived(Math.max(17, String(count).length * 7 + 6) * scale);
  let anchor: SVGForeignObjectElement;
  let panel: HTMLElement;
  $effect(() => {
    if (preview) {
      pinned = true;
      panel.showPopover();
      onPreview();
    }
  });
  let expanded = $state(false);
  // Counts the times the popup opened. Closing and reopening at once (Escape,
  // then C) gives one `toggle` event, so `expanded` never turns false: this
  // is what gives the new thread a fresh box, which takes the focus.
  let openings = $state(0);
  // Resting the pointer on a pin (HOVER_REST_MS) opens its discussion;
  // leaving the pin and the discussion closes it again, unless a click (or
  // keyboard) opened or kept it open.
  let pinned = false;
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  const HOVER_CLOSE_MS = 200;
  /** (Re)starts the rest timer: any pointer movement on the pin restarts it. */
  function hoverIn(event: PointerEvent) {
    if (event.pointerType === "touch") return;
    clearTimeout(hoverTimer);
    // Opening a new thread takes the focus, so it waits for a click.
    if (expanded || moving || newThread || event.buttons !== 0) return;
    hoverTimer = setTimeout(() => {
      if (expanded || moving) return;
      pinned = false;
      panel.showPopover();
    }, HOVER_REST_MS);
  }
  function hoverOut(event: PointerEvent) {
    if (event.pointerType === "touch") return;
    clearTimeout(hoverTimer);
    if (!expanded || pinned) return;
    // A short grace lets the pointer cross from the pin onto the discussion.
    hoverTimer = setTimeout(() => {
      if (expanded && !pinned) panel.hidePopover();
    }, HOVER_CLOSE_MS);
  }
  function clickPin() {
    clearTimeout(hoverTimer);
    if (expanded && pinned) {
      panel.hidePopover();
      return;
    }
    pinned = true;
    if (!expanded) panel.showPopover();
  }
  $effect(() => () => clearTimeout(hoverTimer));
  let placedAbove = $state(false);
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
      placedAbove = above;
      const room = above ? box.top : window.innerHeight - box.bottom;
      panel.style.maxHeight = Math.max(100, room - 26) + "px";
      panel.style.left = left + "px";
      panel.style.top =
        (above ? box.top - 18 - panel.offsetHeight : box.bottom + 18) + "px";
      panel.style.setProperty("--joint", x - left - 1 + "px");
      // The popover uses screen pixels, the outline uses diagram units.
      const zoom = box.width / (2 * radius);
      panel.style.setProperty("--joint-width", HAIRLINE * zoom + "px");
      frame = requestAnimationFrame(follow);
    }
    follow();
    return () => cancelAnimationFrame(frame);
  });
  // The untransformed group shares the diagram camera. Keep the grab
  // offset in world units so grabbing the edge never jumps to the centre.
  let plane: SVGGElement;
  let moving = $state<Point | null>(null);
  const position = $derived(moving ?? point);
  let saving = $state(false);
  // A pin in focus (its discussion open, it being dragged, or its thread
  // picked in the sidebar) takes the app's accent.
  let focused = $derived(expanded || moving !== null || selected);
  let color = $derived(
    focused
      ? "var(--accent)"
      : thread.outdated
        ? "var(--color-warning)"
        : resolved
          ? "var(--muted)"
          : "var(--line-strong)",
  );
  let badgeFill = $derived(
    focused
      ? "var(--accent-fill)"
      : resolved
        ? "var(--muted)"
        : "var(--line-strong)",
  );
  let badgeInk = $derived(
    focused ? "var(--on-accent)" : resolved ? "var(--surface)" : "var(--ink)",
  );
  let suppressClick = false;

  function dragPin(button: HTMLButtonElement) {
    let grab: {
      id: number;
      startX: number;
      startY: number;
      dx: number;
      dy: number;
    } | null = null;
    function world(event: PointerEvent) {
      const matrix = plane.getScreenCTM();
      return matrix
        ? new DOMPoint(event.clientX, event.clientY).matrixTransform(
            matrix.inverse(),
          )
        : null;
    }
    function start(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || grab) return;
      clearTimeout(hoverTimer);
      suppressClick = false;
      if (!onDrop || saving) return;
      const at = world(event);
      if (!at) return;
      button.setPointerCapture(event.pointerId);
      window.addEventListener("keydown", escape, true);
      grab = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        dx: point.x - at.x,
        dy: point.y - at.y,
      };
    }
    function move(event: PointerEvent) {
      if (!grab || grab.id !== event.pointerId) return;
      if (
        !moving &&
        Math.hypot(event.clientX - grab.startX, event.clientY - grab.startY) < 4
      )
        return;
      const at = world(event);
      if (!at) return;
      if (!moving && expanded) panel.hidePopover();
      clearTimeout(hoverTimer);
      suppressClick = true;
      moving = { x: at.x + grab.dx, y: at.y + grab.dy };
    }
    function cancel() {
      if (!grab) return;
      window.removeEventListener("keydown", escape, true);
      const pointerId = grab.id;
      grab = null;
      moving = null;
      if (button.hasPointerCapture(pointerId))
        button.releasePointerCapture(pointerId);
    }
    function finish(event: PointerEvent) {
      if (!grab || grab.id !== event.pointerId) return;
      move(event);
      window.removeEventListener("keydown", escape, true);
      grab = null;
      if (!moving) return;
      const rect = plane.ownerSVGElement?.getBoundingClientRect();
      if (
        !onDrop ||
        !rect ||
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        moving = null;
        return;
      }
      saving = true;
      void store
        .move(thread.id, onDrop(moving))
        .catch((error: unknown) => {
          toastState.show(
            error instanceof Error ? error.message : "Could not move thread.",
            "error",
          );
        })
        .finally(() => {
          moving = null;
          saving = false;
        });
    }
    function escape(event: KeyboardEvent) {
      if (grab && event.key === "Escape") {
        event.stopPropagation();
        suppressClick = true;
        cancel();
      }
    }
    button.addEventListener("pointerdown", start);
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerup", finish);
    button.addEventListener("lostpointercapture", cancel);
    button.addEventListener("pointercancel", cancel);
    return () => {
      cancel();
      button.removeEventListener("pointerdown", start);
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerup", finish);
      button.removeEventListener("lostpointercapture", cancel);
      button.removeEventListener("pointercancel", cancel);
    };
  }
  function stop(event: Event) {
    event.stopPropagation();
  }
  /** Keeps what happens on `node` from the canvas. */
  function isolate(node: HTMLElement) {
    const events = ["mousedown", "pointerdown"];
    // Wheel over a pin zooms the canvas. Wheel over comments scrolls them.
    // A right click there is the browser's (paste), not "New comment".
    if (node.matches("[popover]")) events.push("wheel", "contextmenu");
    // Svelte's `on` lets handlers inside `node` run first; a listener added
    // directly would stop them too, as Svelte calls those from the page's root.
    const off = events.map((event) => on(node, event, stop));
    return () => {
      for (const remove of off) remove();
    };
  }
</script>

<g bind:this={plane}>
  <g transform="translate({position.x} {position.y})">
    <!-- The pin is part of the SVG scene. Only the native popover trigger and
     the discussion use HTML. -->
    {#if !resolved || showResolved}
      <g
        aria-hidden="true"
        pointer-events="none"
        text-anchor="middle"
        font-family="var(--font-sans)"
        font-weight="500"
      >
        <Outline
          testid="thread-pin-outline"
          box={{
            x: -radius,
            y: -radius,
            width: 2 * radius,
            height: 2 * radius,
          }}
          rx={radius}
          fill={focused
            ? "var(--accent-tint)"
            : hovered
              ? "var(--sunken)"
              : "var(--surface)"}
          stroke={color}
          dasharray={resolved ? "3 2" : undefined}
        />
        <!-- Uppercase initials and digits sit above the alphabetic baseline.
         Offset by half the cap height, relative to each label's font size. -->
        <text
          data-testid="thread-pin-initials"
          y={5 * scale}
          font-size={14 * scale}
          fill={color}
        >
          {initials}
        </text>
        {#if !newThread}<Outline
            box={{
              x: 14 * scale - badgeWidth / 2,
              y: 5.5 * scale,
              width: badgeWidth,
              height: 17 * scale,
            }}
            rx={8.5 * scale}
            fill={badgeFill}
            stroke="var(--bg)"
          />
          <text
            data-testid="thread-pin-count"
            x={14 * scale}
            y={18 * scale}
            font-size={11 * scale}
            fill={badgeInk}
          >
            {count}
          </text>{/if}
      </g>
    {/if}
    <foreignObject
      x={-radius}
      y={-radius}
      width={2 * radius}
      height={2 * radius}
      bind:this={anchor}
    >
      {#if !resolved || showResolved}
        <button
          class={["marker", !!onDrop && "movable", !!moving && "dragging"]}
          data-anchor={thread.anchor.kind}
          {@attach dragPin}
          onpointerenter={(event) => {
            hovered = true;
            hoverIn(event);
          }}
          onpointermove={hoverIn}
          onpointerleave={(event) => {
            hovered = false;
            hoverOut(event);
          }}
          data-testid="thread-pin"
          data-resolved={resolved || undefined}
          data-thread={thread.id}
          data-outdated={thread.outdated || undefined}
          aria-label={newThread
            ? "New thread, not sent"
            : `${resolved ? "Resolved thread" : "Thread"} by ${thread.author?.displayName ?? "Someone"}, ${count} comments: ${threadTitle(thread)}`}
          popovertarget={id}
          {@attach isolate}
          onclick={(event) => {
            event.stopPropagation();
            // The pin stays the popover's invoker (so clicking it isn't a light
            // dismiss), but opening and closing is decided here.
            event.preventDefault();
            const dragged = suppressClick && event.detail !== 0;
            suppressClick = false;
            if (!dragged) clickPin();
          }}
        >
        </button>
      {/if}

      <section
        bind:this={panel}
        class={["popup", placedAbove && "above"]}
        {id}
        popover="auto"
        data-testid="thread-preview"
        aria-label={newThread ? "New comment" : "Thread discussion"}
        onbeforetoggle={(event) => {
          if (event.newState === "open") openings += 1;
        }}
        ontoggle={() => {
          expanded = panel.matches(":popover-open");
          if (!expanded) {
            pinned = false;
            newThread?.closed();
            onDismiss();
          }
        }}
        onpointerenter={(event) => {
          if (event.pointerType !== "touch") clearTimeout(hoverTimer);
        }}
        onpointerleave={hoverOut}
        onfocusin={() => {
          // Someone writing a reply must not lose it by moving the pointer.
          clearTimeout(hoverTimer);
          pinned = true;
        }}
        {@attach isolate}
      >
        {#if expanded}
          {#key openings}
            <header class="popup-header">
              <Icon icon={builtin("messages-square")} class="size-4" />
              <span class="min-w-0 flex-1 truncate">
                {thread.anchor.kind === "node"
                  ? thread.anchor.node
                  : thread.anchor.kind === "connection"
                    ? thread.anchor.connection
                    : thread.view}
              </span>
              {#if thread.outdated}<span class="font-sans">Outdated</span>{/if}
              {#if resolved}<span class="font-sans">Resolved</span>{/if}
              <button
                class="btn btn-ghost btn-square btn-xs"
                aria-label="Close discussion"
                title="Close discussion"
                popovertarget={id}
                popovertargetaction="hide"
              >
                <Icon icon={builtin("x")} class="size-4" />
              </button>
            </header>
            <div bind:this={comments} class="overflow-auto overscroll-contain">
              {#each thread.comments as comment (comment.id)}
                <article class="px-3 py-2.5">
                  <div class="mb-1 flex justify-between gap-2 text-sm">
                    <strong class="truncate font-semibold">
                      {comment.author?.displayName ?? "Someone"}
                    </strong>
                    <time class="shrink-0 text-xs tabular-nums text-muted">
                      {when(comment.createdAt)}
                    </time>
                  </div>
                  {#if comment.body === null}<em>
                      Deleted comment
                    </em>{:else}<CommentBody body={comment.body} />{/if}
                </article>
              {/each}
            </div>
            {#if failure}
              <p role="alert" class="px-3 py-1 text-xs text-error">{failure}</p>
            {/if}
            {#if canComment}
              <!-- A long reply scrolls in its box, however far that is
                 dragged: the popup only has the room beside the pin. -->
              <div
                class={[
                  "flex-none px-3 pb-2.5 [&_.textarea]:max-h-32!",
                  newThread && "pt-2.5",
                ]}
              >
                <CommentComposer
                  {draft}
                  autofocus={newThread !== null}
                  submitLabel={newThread ? "Comment" : "Reply"}
                  placeholder={newThread
                    ? "Comment… @mention"
                    : "Reply… @mention"}
                  onSubmit={newThread?.start ?? reply}
                  onDiscard={newThread?.discard}
                />
              </div>
            {/if}
            {#if !newThread}<footer
                class="flex flex-none justify-end gap-1 px-2 py-1"
              >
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
                  Open in sidebar <Icon
                    icon={builtin("arrow-right")}
                    class="size-3"
                  />
                </button>
              </footer>{/if}
          {/key}
        {/if}
      </section>
    </foreignObject>
  </g>
</g>

<style>
  .marker {
    display: block;
    padding: 0;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
    width: 100%;
    height: 100%;
    background: transparent;
  }
  .marker.movable {
    cursor: grab;
    touch-action: none;
  }
  .marker.dragging {
    cursor: grabbing;
  }
  /* The shell (surface, border, header, width) is `popup` in app.css,
     shared with the documentation popup. */
  section {
    cursor: auto;
    user-select: text;
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    overflow: visible;
    transform-origin: var(--joint) top;
  }
  section:not(:popover-open) {
    display: none;
  }
  section.above {
    transform-origin: var(--joint) bottom;
  }
  section::before {
    content: "";
    position: absolute;
    left: var(--joint);
    width: var(--joint-width);
    transform: translateX(-50%);
    height: 19px;
    background: var(--line-strong);
    bottom: 100%;
  }
  section.above::before {
    top: 100%;
    bottom: auto;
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

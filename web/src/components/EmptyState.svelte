<script lang="ts">
  // EmptyState README: what an empty canvas, list or panel shows — what this
  // place is for, and the first step. Centred inside a corner-tick frame,
  // like an empty drawing sheet: a 24px Lucide icon (stroke 1.5) in a 48px
  // hairline square, a title-sm title and one muted sentence (at most
  // 360px), then at most two actions. `tone="error"` draws the icon and
  // title in error ink, for a page that cannot show its content (a model
  // that failed to compile). `children` go between the text and the
  // actions, e.g. the first error. `card` puts it on a surface card with
  // the overlay shadow, for when it floats over a canvas.
  import type { Snippet } from "svelte";
  import { ICON_STROKE_FINE, type ResolvedIcon } from "../iconHelper";
  import Icon from "./Icon.svelte";

  let {
    icon,
    title,
    description,
    level = 2,
    tone = "default",
    card = false,
    actions,
    children,
    testid,
    tour,
  }: {
    icon: ResolvedIcon;
    title: string;
    description: string;
    /** Heading level of the title. */
    level?: 2 | 3;
    tone?: "default" | "error";
    card?: boolean;
    actions?: Snippet;
    children?: Snippet;
    testid?: string;
    tour?: string;
  } = $props();
</script>

<div
  class="empty-state relative flex max-w-[380px] flex-col items-center gap-2 px-8 py-7 text-center {card
    ? 'bg-base-100 shadow-(--shadow-overlay) pointer-events-auto'
    : ''}"
  data-testid={testid}
  data-tour={tour}
>
  <!-- Netrunner: a checker stencil marker in the corner (Motifs README). -->
  <span class="checker motif-checker" aria-hidden="true"></span>
  <div
    class="empty-ico mb-1 grid h-12 w-12 place-items-center {tone === 'error'
      ? 'empty-ico-error'
      : ''}"
  >
    <Icon {icon} strokeWidth={ICON_STROKE_FINE} class="h-6 w-6" />
  </div>
  <svelte:element
    this={`h${level}`}
    class="title text-title-sm {tone === 'error'
      ? 'text-error-ink'
      : 'text-base-content'}"
  >
    {title}
  </svelte:element>
  <p class="max-w-[360px] text-sm text-muted">{description}</p>
  {@render children?.()}
  {#if actions}
    <div class="mt-2 flex flex-col gap-2 sm:flex-row">
      {@render actions()}
    </div>
  {/if}
</div>

<style>
  /* Corner ticks: 10px line-strong arms at each corner. */
  .empty-state::before {
    content: "";
    position: absolute;
    inset: 0;
    pointer-events: none;
    --tick: var(--line-strong);
    background:
      linear-gradient(var(--tick), var(--tick)) left top / 10px 1px no-repeat,
      linear-gradient(var(--tick), var(--tick)) left top / 1px 10px no-repeat,
      linear-gradient(var(--tick), var(--tick)) right top / 10px 1px no-repeat,
      linear-gradient(var(--tick), var(--tick)) right top / 1px 10px no-repeat,
      linear-gradient(var(--tick), var(--tick)) left bottom / 10px 1px no-repeat,
      linear-gradient(var(--tick), var(--tick)) left bottom / 1px 10px no-repeat,
      linear-gradient(var(--tick), var(--tick)) right bottom / 10px 1px
        no-repeat,
      linear-gradient(var(--tick), var(--tick)) right bottom / 1px 10px
        no-repeat;
  }
</style>

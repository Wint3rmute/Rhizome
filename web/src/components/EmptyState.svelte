<script lang="ts">
  // EmptyState README: what an empty canvas, list or panel shows — what this
  // place is for, and the first step. Centred inside a corner-tick frame,
  // like an empty drawing sheet: a 24px Lucide icon (stroke 1.5) in a 48px
  // hairline square, a title-sm title and one muted sentence (at most
  // 360px), then at most two actions.
  import type { Snippet } from "svelte";
  import { ICON_STROKE_FINE, type ResolvedIcon } from "../iconHelper";
  import Icon from "./Icon.svelte";

  let {
    icon,
    title,
    description,
    actions,
    testid,
  }: {
    icon: ResolvedIcon;
    title: string;
    description: string;
    actions?: Snippet;
    testid?: string;
  } = $props();
</script>

<div
  class="empty-state relative flex max-w-[380px] flex-col items-center gap-2 px-8 py-7 text-center"
  data-testid={testid}
>
  <!-- Netrunner: a checker stencil marker in the corner (Motifs README). -->
  <span class="checker motif-checker" aria-hidden="true"></span>
  <div class="empty-ico mb-1 grid h-12 w-12 place-items-center">
    <Icon {icon} strokeWidth={ICON_STROKE_FINE} class="h-6 w-6" />
  </div>
  <div class="title text-[15px] leading-[22px] font-semibold text-base-content">
    {title}
  </div>
  <p class="max-w-[360px] text-sm text-muted">{description}</p>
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

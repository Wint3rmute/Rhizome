<script lang="ts">
  import Icon from "../Icon.svelte";
  import { builtin } from "../../iconHelper";

  const panelLeftOpen = builtin("panel-left-open");
  const panelLeftClose = builtin("panel-left-close");
  const panelRightOpen = builtin("panel-right-open");
  const panelRightClose = builtin("panel-right-close");
  // A side panel of a modular workspace: owns its header (title + hide
  // control), its width, and its restore rail. The panel content arrives as
  // `children` and is left unchanged.
  //
  // Hiding never unmounts the content: the section stays in the DOM with
  // `display: none`, so component state (search text, scroll, open tabs,
  // half-typed edits) survives hide/restore. The restore rail is a slim bar
  // that is only visible while hidden — and the whole bar is the expand
  // control (one large click target, not a fiddly icon button).
  import type { Snippet } from "svelte";
  import type { PaneSide } from "./paneLayout";

  let {
    scope,
    title,
    side,
    width,
    hidden = false,
    responsive = true,
    tourTarget = undefined,
    onhide,
    onshow,
    children,
  }: {
    /**
     * Test-id namespace for the panel and its controls, e.g. `"inventory"`
     * renders `inventory-pane-left` and `inventory-pane-rail-left`.
     */
    scope: string;
    /** Panel title, shown in the header and naming the hide/show controls. */
    title: string;
    /** Which side of the workspace the panel stands on. */
    side: PaneSide;
    /** Panel width in pixels (applied from `md:` up; full width below). */
    width: number;
    /** When true the panel is hidden and the restore rail shows instead. */
    hidden?: boolean;
    /**
     * When false the panel keeps its pixel width below `md:` too, instead of
     * stacking full-width. For pages whose row never stacks (Modeling keeps
     * its fixed sidebars on small screens) so mobile renders exactly as
     * before.
     */
    responsive?: boolean;
    /**
     * Tour anchor (`data-tour`) for the panel, when a guided-tour stop
     * spotlights it.
     */
    tourTarget?: string | undefined;
    /** Hides the panel (width is preserved for the restore). */
    onhide: () => void;
    /** Restores the panel at its preserved width. */
    onshow: () => void;
    /** Panel content — stays mounted across hide/restore. */
    children: Snippet;
  } = $props();

  const panelId = $derived(`${scope}-pane-${side}`);
  const hideLabel = $derived(`Hide ${title}`);
  const showLabel = $derived(`Show ${title}`);
</script>

<!-- Restore rail: a slim bar while the panel is hidden. The whole bar is
     one button — a large click target instead of a fiddly icon — with an
     explicit pointer cursor (Tailwind v4 does not put one on buttons) and
     hover feedback so its clickability is obvious. -->
<button
  type="button"
  data-testid="{scope}-pane-rail-{side}"
  style:display={hidden ? "" : "none"}
  onclick={onshow}
  aria-label={showLabel}
  title={showLabel}
  aria-expanded="false"
  aria-controls={panelId}
  class="shrink-0 flex md:flex-col items-center justify-center gap-1 bg-base-100 text-muted md:w-9 px-2 py-3 cursor-pointer hover:bg-sunken hover:text-base-content transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
>
  <Icon
    icon={side === "left" ? panelLeftOpen : panelRightOpen}
    class="h-4 w-4"
  />
</button>

<section
  id={panelId}
  aria-label={title}
  data-testid="{scope}-pane-{side}"
  data-tour={tourTarget}
  style:display={hidden ? "none" : ""}
  style:--pane-width="{width}px"
  class="shrink-0 {responsive
    ? 'w-full md:w-[var(--pane-width)]'
    : 'w-[var(--pane-width)]'} bg-base-100 text-base-content flex flex-col min-h-0 overflow-hidden"
>
  <!-- Pane README: a 36px header, the title in mono label-sm muted, icon-only
       ghost actions on the right, a line bottom edge. -->
  <header
    class="flex h-9 shrink-0 items-center gap-2 pl-3 pr-1.5 border-b border-line"
  >
    <h2
      class="flex-1 min-w-0 truncate font-mono text-[11px] leading-[14px] font-medium uppercase tracking-[0.06em] text-muted"
    >
      {title}
    </h2>
    <button
      type="button"
      class="btn btn-ghost btn-xs btn-square"
      onclick={onhide}
      aria-label={hideLabel}
      title={hideLabel}
      aria-expanded="true"
      aria-controls={panelId}
      data-testid="{scope}-pane-hide-{side}"
    >
      <Icon
        icon={side === "left" ? panelLeftClose : panelRightClose}
        class="h-4 w-4"
      />
    </button>
  </header>
  <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
    {@render children()}
  </div>
</section>

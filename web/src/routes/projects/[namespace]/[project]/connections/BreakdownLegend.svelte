<script lang="ts">
  // What the marks of a breakdown mean. It is read once or twice, so it opens
  // on request instead of taking a line of the page.
  import Icon from "../../../../../components/Icon.svelte";
  import { builtin } from "../../../../../iconHelper";
  import Route from "../modeling/primitives/Route.svelte";

  const id = $props.id();
  let button: HTMLButtonElement;
  let place = $state({ top: 0, right: 0 });
  // A popover is in the top layer, so the page's scrolling pane can't clip it.
  function open(event: ToggleEvent) {
    if (event.newState !== "open") return;
    const { bottom, right } = button.getBoundingClientRect();
    place = {
      top: bottom + 4,
      right: document.documentElement.clientWidth - right,
    };
  }

  const icons = [
    { icon: "leaf", tone: "text-success-ink", text: "Leaf, the final layer" },
    { icon: "link-2", tone: "", text: "Shared by several connections" },
    {
      icon: "circle-dashed",
      tone: "text-warning-ink",
      text: "Incomplete in a layer below",
    },
    {
      icon: "triangle-exclamation-point",
      tone: "text-warning-ink",
      text: "Needs a fix here",
    },
  ];
</script>

<button
  bind:this={button}
  type="button"
  class="btn btn-ghost btn-sm shrink-0"
  popovertarget={id}
>
  Legend
</button>
<dl
  {id}
  popover="auto"
  aria-label="Legend"
  class="legend border border-line-strong bg-(--surface) text-base-content shadow-(--shadow-overlay) px-4 py-3 text-xs"
  style:top="{place.top}px"
  style:right="{place.right}px"
  style:max-width="calc(100vw - {place.right + 8}px)"
  onbeforetoggle={open}
>
  <!-- The list on a narrow screen has no lines. -->
  <div class="hidden @min-[600px]:contents">
    <dt><Icon icon={builtin("arrow-right")} class="size-4 text-muted" /></dt>
    <dd>Connection, in its declared direction</dd>
    <dt>
      <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
        <Route
          points={[
            { x: 8, y: 0 },
            { x: 8, y: 15 },
          ]}
          tip
          stroke="var(--muted)"
          dasharray="4 2"
        />
      </svg>
    </dt>
    <dd>Realized by</dd>
  </div>
  {#each icons as { icon, tone, text } (icon)}
    <dt><Icon icon={builtin(icon)} class="size-4 {tone}" /></dt>
    <dd>{text}</dd>
  {/each}
</dl>

<style>
  .legend {
    position: fixed;
    inset: auto;
    margin: 0;
  }
  .legend:popover-open {
    display: grid;
    grid-template-columns: auto auto;
    gap: 8px 12px;
    align-items: center;
  }
</style>

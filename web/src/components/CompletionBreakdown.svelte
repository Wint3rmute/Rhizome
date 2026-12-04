<script lang="ts">
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  export interface CategoryScore {
    complete: number;
    partial: number;
    incomplete: number;
    pct: number;
  }

  interface Props {
    overallPct: number;
    completeTotal: number;
    grandTotal: number;
    components: CategoryScore;
    ports: CategoryScore;
    connections: CategoryScore;
    messages: CategoryScore;
  }

  let {
    overallPct,
    completeTotal,
    grandTotal,
    components,
    ports,
    connections,
    messages,
  }: Props = $props();

  /** Verdict colour for a percentage; one scale for the ring, the figures and the bars. */
  const tone = (pct: number) =>
    pct >= 80
      ? "text-success-ink"
      : pct >= 50
        ? "text-warning-ink"
        : "text-error-ink";

  // Same Lucide icons as the stats row above, so both read as one set.
  const componentsIcon = builtin("boxes");
  const portsIcon = builtin("zap");
  const connectionsIcon = builtin("arrow-right-left");
  const messagesIcon = builtin("mail");

  const rows = $derived([
    {
      label: "Components",
      icon: componentsIcon,
      cat: components,
    },
    {
      label: "Ports",
      icon: portsIcon,
      cat: ports,
    },
    {
      label: "Connections",
      icon: connectionsIcon,
      cat: connections,
    },
    {
      label: "Messages",
      icon: messagesIcon,
      cat: messages,
    },
  ]);
</script>

<section class="card overflow-hidden" aria-labelledby="completion-title">
  <header
    class="flex h-9 shrink-0 items-center gap-3 border-b border-base-300 px-4"
  >
    <h2
      id="completion-title"
      class="font-mono text-xs font-medium tracking-[0.06em] uppercase"
    >
      Completion breakdown
    </h2>
  </header>
  <div class="p-4">
    <!-- Radial summary -->
    <div
      class="flex flex-col sm:flex-row items-center gap-6 mb-4 p-4 bg-base-100"
    >
      <div
        class="radial-progress {tone(overallPct)} shrink-0"
        style="--value: {overallPct}; --size: 8rem; --thickness: 8px"
        role="progressbar"
        aria-label="Overall completion"
        aria-valuenow={overallPct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span class="text-2xl font-bold tabular-nums {tone(overallPct)}">
          {overallPct}%
        </span>
      </div>
      <div class="flex-1 text-center sm:text-left">
        <div class="text-xl font-semibold text-base-content mb-1">
          {#if overallPct === 100}
            Model fully specified
          {:else if overallPct >= 80}
            Nearly complete
          {:else if overallPct >= 50}
            Work in progress
          {:else if overallPct > 0}
            Early stage
          {:else}
            Not yet started
          {/if}
        </div>
        <p class="text-sm text-muted">
          {completeTotal} entities fully specified out of {grandTotal} total
        </p>
        <div
          class="flex gap-4 mt-3 justify-center sm:justify-start text-xs text-muted"
        >
          <span class="flex items-center gap-1">
            <span class="inline-block w-2 h-2 rounded-full bg-success"
            ></span>Complete
          </span>
          <span class="flex items-center gap-1">
            <span class="inline-block w-2 h-2 rounded-full bg-warning"
            ></span>Partial
          </span>
          <span class="flex items-center gap-1">
            <span class="inline-block w-2 h-2 rounded-full bg-base-content/40"
            ></span>Incomplete
          </span>
        </div>
      </div>
    </div>

    <!-- Category grid -->
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {#each rows as row (row.label)}
        {@const total = row.cat.complete + row.cat.partial + row.cat.incomplete}
        <div class="bg-base-100 p-4 flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <Icon icon={row.icon} class="h-5 w-5 text-muted shrink-0" />
              <span class="font-semibold text-base-content">{row.label}</span>
            </div>
            <span class="text-lg font-bold tabular-nums {tone(row.cat.pct)}">
              {row.cat.pct}%
            </span>
          </div>
          <progress
            class="progress w-full {tone(row.cat.pct)}"
            value={row.cat.pct}
            max="100"
            aria-label="{row.label} completion"
          >
          </progress>
          <div class="flex gap-2 text-xs flex-wrap">
            {#if total === 0}
              <span class="badge badge-sm badge-ghost text-muted">
                none defined
              </span>
            {:else}
              <span class="badge badge-sm badge-soft badge-success">
                {row.cat.complete} complete
              </span>
              <span class="badge badge-sm badge-soft badge-warning">
                {row.cat.partial} partial
              </span>
              <span class="badge badge-sm badge-ghost text-muted">
                {row.cat.incomplete} incomplete
              </span>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  </div>
</section>

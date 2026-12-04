<script lang="ts">
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  const systemsIcon = builtin("archive");
  const componentsIcon = builtin("boxes");
  const portsIcon = builtin("zap");
  const connectionsIcon = builtin("arrow-right-left");
  const completionIcon = builtin("circle-check");

  interface Props {
    systemCount: number;
    componentCount: number;
    leafCount: number;
    compositeCount: number;
    portCount: number;
    portsPct: number;
    connectionCount: number;
    connectionsPct: number;
    overallPct: number;
    /** Stack the figures in one column (a sidebar) instead of a row. */
    vertical?: boolean;
  }

  let {
    systemCount,
    componentCount,
    leafCount,
    compositeCount,
    portCount,
    portsPct,
    connectionCount,
    connectionsPct,
    overallPct,
    vertical = false,
  }: Props = $props();
</script>

<!-- Structure is hairlines, not shadows; the figures carry no colour of
     their own (only the completion verdict does). -->
<section class="card overflow-hidden" aria-labelledby="summary-title">
  <header
    class="flex h-9 shrink-0 items-center gap-3 border-b border-base-300 px-4"
  >
    <h2
      id="summary-title"
      class="font-mono text-xs font-medium tracking-[0.06em] uppercase"
    >
      Summary
    </h2>
  </header>
  <div
    class="stats stats-vertical w-full bg-base-100 {vertical
      ? ''
      : 'sm:stats-horizontal'}"
  >
    <div class="stat">
      <div class="stat-figure text-muted">
        <Icon icon={systemsIcon} class="h-6 w-6" />
      </div>
      <div class="stat-title text-base-content/60">Systems</div>
      <div class="stat-value text-base-content">{systemCount}</div>
      <div class="stat-desc text-base-content/50">
        {systemCount === 1 ? "system" : "systems"} in project
      </div>
    </div>

    <div class="stat">
      <div class="stat-figure text-muted">
        <Icon icon={componentsIcon} class="h-6 w-6" />
      </div>
      <div class="stat-title text-base-content/60">Components</div>
      <div class="stat-value text-base-content">{componentCount}</div>
      <div class="stat-desc text-base-content/50">
        {leafCount} atomic · {compositeCount} composite
      </div>
    </div>

    <div class="stat">
      <div class="stat-figure text-muted">
        <Icon icon={portsIcon} class="h-6 w-6" />
      </div>
      <div class="stat-title text-base-content/60">Ports</div>
      <div class="stat-value text-base-content">{portCount}</div>
      <div class="stat-desc text-base-content/50">{portsPct}% defined</div>
    </div>

    <div class="stat">
      <div class="stat-figure text-muted">
        <Icon icon={connectionsIcon} class="h-6 w-6" />
      </div>
      <div class="stat-title text-base-content/60">Connections</div>
      <div class="stat-value text-base-content">{connectionCount}</div>
      <div class="stat-desc text-base-content/50">
        {connectionsPct}% defined
      </div>
    </div>

    <div class="stat">
      <div class="stat-figure text-muted">
        <Icon icon={completionIcon} class="h-6 w-6" />
      </div>
      <div class="stat-title text-base-content/60">Completion</div>
      <div
        class="stat-value {overallPct >= 80
          ? 'text-success-ink'
          : overallPct >= 50
            ? 'text-warning-ink'
            : 'text-error-ink'}"
      >
        {overallPct}%
      </div>
      <div class="stat-desc text-base-content/50">Overall completion score</div>
    </div>
  </div>
</section>

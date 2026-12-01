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
  }: Props = $props();
</script>

<div class="stats stats-vertical sm:stats-horizontal shadow bg-base-200 w-full">
  <div class="stat">
    <div class="stat-figure text-info">
      <Icon icon={systemsIcon} class="h-8 w-8" />
    </div>
    <div class="stat-title text-base-content/60">Systems</div>
    <div class="stat-value text-base-content">{systemCount}</div>
    <div class="stat-desc text-base-content/50">
      {systemCount === 1 ? "system" : "systems"} in project
    </div>
  </div>

  <div class="stat">
    <div class="stat-figure text-primary">
      <Icon icon={componentsIcon} class="h-8 w-8" />
    </div>
    <div class="stat-title text-base-content/60">Components</div>
    <div class="stat-value text-base-content">{componentCount}</div>
    <div class="stat-desc text-base-content/50">
      {leafCount} atomic · {compositeCount} composite
    </div>
  </div>

  <div class="stat">
    <div class="stat-figure text-secondary">
      <Icon icon={portsIcon} class="h-8 w-8" />
    </div>
    <div class="stat-title text-base-content/60">Ports</div>
    <div class="stat-value text-base-content">{portCount}</div>
    <div class="stat-desc text-base-content/50">{portsPct}% defined</div>
  </div>

  <div class="stat">
    <div class="stat-figure text-accent">
      <Icon icon={connectionsIcon} class="h-8 w-8" />
    </div>
    <div class="stat-title text-base-content/60">Connections</div>
    <div class="stat-value text-base-content">{connectionCount}</div>
    <div class="stat-desc text-base-content/50">{connectionsPct}% defined</div>
  </div>

  <div class="stat">
    <div class="stat-figure text-success-ink">
      <Icon icon={completionIcon} class="h-8 w-8" />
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

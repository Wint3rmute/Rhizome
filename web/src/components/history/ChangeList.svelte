<script lang="ts">
  // What changed in the model, one line each. The same line several times
  // over (an icon picked again and again) reads once, with a count.
  import { groupLines } from "../../account/activityText";

  let {
    lines,
    more = 0,
    testid,
  }: {
    lines: string[];
    /** Changes made beyond the ones in `lines`. */
    more?: number;
    testid?: string;
  } = $props();
</script>

<ul class="space-y-0.5 text-base-content" data-testid={testid}>
  {#each groupLines(lines) as line (line.text)}
    <li class="text-xs [overflow-wrap:anywhere]">
      {line.text}
      {#if line.count > 1}
        <span class="text-muted tabular-nums">×{line.count}</span>
      {/if}
    </li>
  {/each}
  {#if more > 0}
    <li class="text-xs text-muted">and {more} more</li>
  {/if}
</ul>

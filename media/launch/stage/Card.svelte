<script lang="ts">
  // The app's Diagnostics panel, cut down to a card: its header and its rows,
  // with every message in full.
  import type { DiagnosticJS } from "rhizome";
  import DiagnosticRow from "../../../web/src/components/DiagnosticRow.svelte";
  import PanelHeader from "../../../web/src/components/PanelHeader.svelte";

  let { rows }: { rows: DiagnosticJS[] } = $props();
</script>

<div id="card" class="w-[440px] border border-line bg-chrome pb-1 text-on-chrome">
  <PanelHeader title="Diagnostics" inset="pane" bordered={false} />
  <ul class="text-sm">
    {#each rows as row (row.message)}
      <DiagnosticRow
        diagnostic={row}
        location={{ label: `${row.file}:${row.line}`, href: null }}
        onselect={() => {}}
      />
    {/each}
  </ul>
</div>

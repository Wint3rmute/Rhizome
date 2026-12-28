<script lang="ts">
  // Story host only: MonacoEditor fills whatever box it is given (`h-full`), and
  // a Storybook story root has no height of its own — so without one the editor
  // lays out at zero, renders no lines, and every assertion about its content
  // passes vacuously. Same reason DiagramCanvasHost supplies an <svg> with
  // explicit dimensions.
  import type * as monaco from "monaco-editor";
  import MonacoEditor from "./MonacoEditor.svelte";

  let {
    value = $bindable(),
    language = "hcl",
    markers = [],
    incoming,
  }: {
    value: string;
    language?: string;
    markers?: monaco.editor.IMarkerData[];
    /** A text that arrives later, at the press of a button. */
    incoming?: string;
  } = $props();
</script>

<div class="p-4">
  <div class="h-96 overflow-hidden border border-base-300">
    <MonacoEditor bind:value {language} {markers} />
  </div>
  {#if incoming !== undefined}
    <button class="btn btn-sm" onclick={() => (value = incoming)}>Load</button>
  {/if}
</div>

<script lang="ts">
  // Story host only: ThreadPinsLayer is an SVG fragment, wired here to a
  // ThreadsUi as Modeling does it.
  import type { ThreadsUi } from "../../../../../threads/threadsUi.svelte";
  import ThreadPinsLayer from "./ThreadPinsLayer.svelte";

  let { ui, view }: { ui: ThreadsUi; view: string } = $props();
</script>

<svg width="640" height="240" viewBox="0 0 640 240">
  <ThreadPinsLayer
    scene={{ nodes: [], edges: [], notes: [], overlays: [] }}
    visible={ui.visible}
    showResolved={ui.showResolved}
    opacity={1}
    threads={ui.store.threads}
    store={ui.store}
    newThread={ui.newThread(view)}
    startedId={ui.startedId}
    previewId={ui.previewId}
    onPreview={() => (ui.previewId = null)}
    me={ui.me}
    canComment={ui.canComment}
  />
</svg>

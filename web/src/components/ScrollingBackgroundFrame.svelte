<script lang="ts">
  // Story-only host: ScrollingBackground fills a `relative overflow-hidden`
  // parent, which Storybook's fullscreen layout does not provide.
  import ScrollingBackground from "./ScrollingBackground.svelte";
</script>

<div class="relative h-screen w-full overflow-hidden">
  <ScrollingBackground />
</div>

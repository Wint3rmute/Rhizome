<script lang="ts">
  import CommandPalette from "../components/palette/CommandPalette.svelte";
  import {
    isPaletteShortcut,
    type PaletteItem,
  } from "../components/palette/commandPalette";
  import { takePaletteRequest } from "./paletteRequest.svelte";

  let {
    projectId = null,
    items,
    title,
    placeholder,
    emptyMessage,
    onopen,
  }: {
    projectId?: string | null;
    items: PaletteItem[];
    title: string;
    placeholder: string;
    emptyMessage: string;
    onopen: () => Promise<void>;
  } = $props();

  let open = $state(false);

  function show(): void {
    if (open) return;
    open = true;
    void onopen();
  }

  function handleSelect(item: PaletteItem): void {
    // Close before navigation or opening another dialog.
    open = false;
    item.action?.();
  }

  $effect(() => {
    if (takePaletteRequest() === projectId) show();
  });

  // Capture before Monaco can consume Ctrl/Cmd-K as a chord prefix.
  function onKeyDown(event: KeyboardEvent): void {
    if (!isPaletteShortcut(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (open) open = false;
    else show();
  }
</script>

<svelte:window onkeydowncapture={onKeyDown} />

<CommandPalette
  isOpen={open}
  {items}
  {title}
  {placeholder}
  {emptyMessage}
  onselect={handleSelect}
  onclose={() => (open = false)}
/>

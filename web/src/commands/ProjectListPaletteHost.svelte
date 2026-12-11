<script lang="ts">
  // The palette outside a project: on the landing page (/) and the projects
  // list (/projects) it offers opening and creating projects. The project
  // palette (./PaletteHost.svelte) mounts in the project layout; this one
  // mounts in the root layout and stays silent whenever a project is open, so
  // the two never answer the same chord.
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import CommandPalette from "../components/palette/CommandPalette.svelte";
  import {
    isPaletteShortcut,
    type PaletteItem,
  } from "../components/palette/commandPalette";
  import ExamplePickerModal from "../components/ExamplePickerModal.svelte";
  import {
    createEmptyProject,
    listProjectsByRecency,
    openProject,
  } from "../components/projectActions";
  import { cycleTheme } from "../ThemeState.svelte";
  import type { Project } from "../vfs/types";
  import { projectListItems } from "./projectListItems";

  // `pathname` defaults to the live route; stories override it (same seam as
  // PaletteHost).
  let { pathname = page.url.pathname }: { pathname?: string } = $props();

  let active = $derived(/^\/projects\/?$|^\/$/.test(pathname));
  let open = $state(false);
  let showExamples = $state(false);
  let projects = $state<Project[]>([]);

  let items = $derived<PaletteItem[]>(
    projectListItems(projects, {
      onOpen: (project) => void openProject(project),
      onCreateEmpty: () => void createEmptyProject(),
      onCreateFromExample: () => (showExamples = true),
      onCycleTheme: () => cycleTheme(),
    }),
  );

  // Read fresh on every open so a project created a moment ago is listed.
  async function show(): Promise<void> {
    if (open) {
      open = false;
      return;
    }
    open = true;
    try {
      projects = await listProjectsByRecency();
    } catch {
      projects = [];
    }
  }

  function handleSelect(item: PaletteItem): void {
    open = false;
    item.action?.();
  }

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!active || !isPaletteShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      void show();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  });
</script>

{#if active}
  <CommandPalette
    isOpen={open}
    {items}
    title="Projects"
    placeholder="Search projects and commands…"
    emptyMessage="No matching projects or commands"
    onselect={handleSelect}
    onclose={() => (open = false)}
  />
  <ExamplePickerModal bind:open={showExamples} />
{/if}

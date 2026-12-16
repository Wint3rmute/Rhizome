<script lang="ts">
  import PaletteHost from "./PaletteHost.svelte";
  import ExamplePickerModal from "../components/ExamplePickerModal.svelte";
  import {
    createEmptyProject,
    listProjectsByRecency,
    openProject,
  } from "../components/projectActions";
  import { cycleTheme } from "../ThemeState.svelte";
  import type { Project } from "../vfs/types";
  import { projectListItems } from "./projectListItems";

  let showExamples = $state(false);
  let projects = $state<Project[]>([]);

  let items = $derived(
    projectListItems(projects, {
      onOpen: (project) => void openProject(project),
      onCreateEmpty: () => void createEmptyProject(),
      onCreateFromExample: () => (showExamples = true),
      onCycleTheme: () => cycleTheme(),
    }),
  );

  // Read fresh on every open so a project created a moment ago is listed.
  async function loadProjects(): Promise<void> {
    try {
      projects = await listProjectsByRecency();
    } catch {
      projects = [];
    }
  }
</script>

<PaletteHost
  {items}
  title="Projects"
  placeholder="Search projects and commands…"
  emptyMessage="No matching projects or commands"
  onopen={loadProjects}
/>
<ExamplePickerModal bind:open={showExamples} />

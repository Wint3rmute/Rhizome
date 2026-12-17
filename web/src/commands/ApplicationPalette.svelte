<script lang="ts">
  import PaletteHost from "./PaletteHost.svelte";
  import ExamplePickerModal from "../components/ExamplePickerModal.svelte";
  import {
    createEmptyProject,
    importProjectFromZip,
    listProjectsByRecency,
    openProject,
  } from "../components/projectActions";
  import { cycleTheme } from "../ThemeState.svelte";
  import type { Project } from "../vfs/types";
  import { projectListItems } from "./projectListItems";

  let showExamples = $state(false);
  let projects = $state<Project[]>([]);
  let importInput = $state<HTMLInputElement | undefined>(undefined);

  let items = $derived(
    projectListItems(projects, {
      onOpen: (project) => void openProject(project),
      onCreateEmpty: () => void createEmptyProject(),
      onCreateFromExample: () => (showExamples = true),
      onImportProject: () => importInput?.click(),
      onCycleTheme: () => cycleTheme(),
    }),
  );

  async function onImportFile(event: Event) {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;
    const file = input.files?.[0];
    input.value = "";
    if (file === undefined) return;
    await importProjectFromZip(file);
    await loadProjects();
  }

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
<input
  bind:this={importInput}
  type="file"
  accept=".zip,application/zip"
  class="hidden"
  data-testid="import-project-input"
  onchange={onImportFile}
/>
<ExamplePickerModal bind:open={showExamples} />

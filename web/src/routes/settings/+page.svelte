<script lang="ts">
  import { afterNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import ApplicationSettingsPage from "../../components/ApplicationSettingsPage.svelte";
  import {
    createProjectWithFiles,
    projectStore,
  } from "../../ProjectState.svelte";
  import { get_example_projects } from "../../rhizome_wasm_wrapper";
  import { toastState } from "../../ToastState.svelte";
  import { requestTourStart } from "../../tour/tourRequest.svelte";
  import { projectIdFromParams, projectParams } from "../../vfs/projectId";

  // Leaving the project layout clears the active project. Prefer the
  // project we came from when starting the tour.
  let previousProject: string | undefined;
  afterNavigate(({ from }) => {
    const { namespace, project } = from?.params ?? {};
    if (namespace && project)
      previousProject = projectIdFromParams({ namespace, project });
  });

  async function startTourFlow(): Promise<void> {
    let id = previousProject ?? (await projectStore.listProjects())[0]?.id;
    if (!id) {
      const drone = get_example_projects().find(
        (example) => example.id === "drone",
      );
      if (!drone) return;
      toastState.show("Creating a new project for the introduction", "info");
      const created = await createProjectWithFiles(drone.name, drone.files);
      id = created.id;
    }
    await goto(
      resolve("/projects/[namespace]/[project]/overview", projectParams(id)),
    );
    requestTourStart(id);
  }
</script>

<svelte:head><title>Rhizome: Application Settings</title></svelte:head>
<ApplicationSettingsPage onstarttour={startTourFlow} />

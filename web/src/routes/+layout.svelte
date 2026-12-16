<script lang="ts">
  import "../app.css";
  import { page } from "$app/state";
  import { afterNavigate } from "$app/navigation";
  import { MediaQuery } from "svelte/reactivity";
  import { getCurrentProject } from "../ProjectState.svelte";
  import ApplicationSidebar from "../components/ApplicationSidebar.svelte";
  import Navbar from "../components/Navbar.svelte";
  import WelcomeBanner from "../components/WelcomeBanner.svelte";
  import ProjectListPaletteHost from "../commands/ProjectListPaletteHost.svelte";
  import ToastContainer from "../components/ToastContainer.svelte";
  import DialogHost from "../components/DialogHost.svelte";

  let { children } = $props();
  const desktop = new MediaQuery("(min-width: 64rem)");
  // Override the default until we cross a project boundary or resize.
  // Switching between tabs in the same project preserves the user's choice.
  let inProject = $derived(!!page.params.project);
  let projectsPalette = $state<{ show: () => Promise<void> } | undefined>();
  let sidebarOpen = $derived(desktop.current && !inProject);
  afterNavigate(() => {
    if (!desktop.current) sidebarOpen = false;
  });
  function dismissDrawer(event: KeyboardEvent) {
    if (!desktop.current && sidebarOpen && event.key === "Escape") {
      sidebarOpen = false;
      document.getElementById("sidebar-toggle")?.focus();
    }
  }
</script>

<svelte:window onkeydown={dismissDrawer} />

<div class="h-screen w-screen flex flex-col bg-base-100 text-base-content">
  <Navbar
    openProjectsPalette={() => void projectsPalette?.show()}
    {sidebarOpen}
    toggleSidebar={() => (sidebarOpen = !sidebarOpen)}
  />
  <WelcomeBanner />
  <div
    class="drawer flex-1 min-h-0 grid-rows-1"
    class:drawer-open={desktop.current && sidebarOpen}
  >
    <input
      type="checkbox"
      class="drawer-toggle"
      hidden
      checked={!desktop.current && sidebarOpen}
    />
    <div
      class="drawer-side h-full max-lg:absolute transition-none *:transition-none"
      inert={!sidebarOpen}
    >
      {#if !desktop.current}
        <button
          type="button"
          class="drawer-overlay"
          aria-label="Dismiss sidebar"
          title="Dismiss sidebar"
          onclick={() => (sidebarOpen = false)}
        ></button>
      {/if}
      <ApplicationSidebar />
    </div>
    <div
      class="drawer-content flex flex-col min-h-0"
      inert={!desktop.current && sidebarOpen}
    >
      {@render children()}
    </div>
  </div>
  {#if !getCurrentProject()}
    <ProjectListPaletteHost bind:this={projectsPalette} />
  {/if}
  <ToastContainer />
  <DialogHost />
</div>

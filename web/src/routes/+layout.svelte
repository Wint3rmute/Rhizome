<script lang="ts">
  import "../app.css";
  import { page } from "$app/state";
  import { afterNavigate } from "$app/navigation";
  import { MediaQuery } from "svelte/reactivity";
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
  <Navbar {sidebarOpen} toggleSidebar={() => (sidebarOpen = !sidebarOpen)} />
  <WelcomeBanner />
  <div class="relative flex flex-1 min-h-0">
    {#if sidebarOpen}
      {#if !desktop.current}
        <button
          type="button"
          class="absolute inset-0 z-20 bg-scrim"
          aria-label="Dismiss sidebar"
          title="Dismiss sidebar"
          onclick={() => (sidebarOpen = false)}
        ></button>
      {/if}
      <ApplicationSidebar />
    {/if}
    <div
      class="flex flex-col flex-1 min-w-0 min-h-0"
      inert={!desktop.current && sidebarOpen}
    >
      {@render children()}
    </div>
  </div>
  <ProjectListPaletteHost />
  <ToastContainer />
  <DialogHost />
</div>

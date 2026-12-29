<script lang="ts">
  import "../app.css";
  import { page } from "$app/state";
  import { afterNavigate } from "$app/navigation";
  import { MediaQuery } from "svelte/reactivity";
  import { netActivity, wouldLoseEdits } from "../netActivity";
  import { getCurrentProject } from "../ProjectState.svelte";
  import ApplicationSidebar from "../components/ApplicationSidebar.svelte";
  import Navbar from "../components/Navbar.svelte";
  import WelcomeBanner from "../components/WelcomeBanner.svelte";
  import ApplicationPalette from "../commands/ApplicationPalette.svelte";
  import { toastState } from "../ToastState.svelte";
  import ToastContainer from "../components/ToastContainer.svelte";
  import DialogHost from "../components/DialogHost.svelte";
  import ServerUnreachable from "../components/ServerUnreachable.svelte";
  import { formatPageTitle, pageLabelForPath } from "../commands/pageTitle";
  import type { LayoutProps } from "./$types";

  let { data, children }: LayoutProps = $props();
  const desktop = new MediaQuery("(min-width: 64rem)");
  // Override the default until we cross a project boundary or resize.
  // Switching between tabs in the same project preserves the user's choice.
  let inProject = $derived(!!page.params.project);
  let sidebarOpen = $derived(desktop.current && !inProject);
  afterNavigate(() => {
    if (!desktop.current) sidebarOpen = false;
  });
  // Edits the server has not taken live only in this page: the browser asks
  // before it is closed or reloaded.
  function keepEdits(event: BeforeUnloadEvent) {
    if (
      wouldLoseEdits(netActivity.snapshot()) ||
      // Such a toast holds the edits of a project that is gone.
      toastState.toasts.some((toast) => toast.action !== undefined)
    )
      event.preventDefault();
  }
  function dismissDrawer(event: KeyboardEvent) {
    if (!desktop.current && sidebarOpen && event.key === "Escape") {
      sidebarOpen = false;
      document.getElementById("sidebar-toggle")?.focus();
    }
  }
  // Every page's tab title is set here, in the layout they all share. Svelte
  // leaves the title as the last page set it, so a title set by the project
  // layout stayed in the tab after going home.
  let tabTitle = $derived(
    page.route.id === "/settings"
      ? "Rhizome: Application Settings"
      : formatPageTitle(
          getCurrentProject()?.name ?? null,
          pageLabelForPath(page.url.pathname),
        ),
  );
</script>

<svelte:head>
  <title>{tabTitle}</title>
</svelte:head>

<svelte:window onkeydown={dismissDrawer} onbeforeunload={keepEdits} />

{#if data.serverReachable}
  <div class="h-screen w-screen flex flex-col bg-base-100 text-base-content">
    <Navbar {sidebarOpen} toggleSidebar={() => (sidebarOpen = !sidebarOpen)} />
    <WelcomeBanner />
    <div
      class={[
        "drawer flex-1 min-h-0 grid-rows-1",
        desktop.current && sidebarOpen && "drawer-open",
      ]}
    >
      <input
        type="checkbox"
        class="drawer-toggle"
        hidden
        checked={!desktop.current && sidebarOpen}
      />
      <!-- z-25 on mobile: over everything a page layers in itself (up to z-20),
           under the navbar (z-30) and its menus, and full-screen overlays. -->
      <div
        class="drawer-side h-full max-lg:absolute max-lg:z-25 transition-none *:transition-none"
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
      <ApplicationPalette />
    {/if}
    <ToastContainer />
    <DialogHost />
  </div>
{:else}
  <ServerUnreachable />
{/if}

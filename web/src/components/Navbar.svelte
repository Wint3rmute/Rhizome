<script lang="ts">
  import { projectParams } from "../vfs/projectId";
  import Kbd from "./Kbd.svelte";
  import Icon from "./Icon.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import {
    createProjectWithFiles,
    getCurrentProject,
    getCurrentProjectId,
    projectStore,
  } from "../ProjectState.svelte";
  import { get_example_projects } from "../rhizome_wasm_wrapper";
  import { toastState } from "../ToastState.svelte";
  import { builtin, resolveIcon, ICON_STROKE_EMPHASIS } from "../iconHelper";
  import { TOUR_TARGETS } from "../tour/tourTargets";
  import { requestTourStart } from "../tour/tourRequest.svelte";
  import { WORKSPACE_PAGES } from "../commands/workspacePages";
  import { requestPalette } from "../commands/paletteRequest.svelte";
  import { getSettingsRequest } from "../commands/settingsRequest.svelte";
  import { paletteShortcutHint } from "./palette/commandPalette";
  import {
    ariaKeyShortcuts,
    isDialogOpen,
    isTypingTarget,
    matchShortcut,
  } from "../shortcuts/registry";
  import { getShortcutsHelpRequest } from "../commands/shortcutsHelpRequest.svelte";
  import LogoMark from "./LogoMark.svelte";
  import SettingsModal from "./SettingsModal.svelte";
  import ShortcutsHelpModal from "./ShortcutsHelpModal.svelte";
  import AccountMenu from "./account/AccountMenu.svelte";
  import InboxBell from "./threads/InboxBell.svelte";
  import { getAccount, hasAccounts } from "../account/accountState.svelte";
  import type { Account } from "../account/account";
  import { pinSearch } from "../history/history";
  import { projectPin } from "../history/pin.svelte";

  let settingsOpen = $state(false);

  // A palette action (project layout) asks for settings through a shared
  // request — the two layouts share no props, same as the palette/tour pair.
  // Settings is global, so the request is a bare generation bump with no
  // project to aim at.
  let lastHandledSettingsRequest = 0;
  $effect(() => {
    const { generation } = getSettingsRequest();
    if (generation === lastHandledSettingsRequest) return;
    lastHandledSettingsRequest = generation;
    settingsOpen = true;
  });

  // The keyboard shortcuts help: opened by `?` anywhere (registry:
  // help.open) or by the palette's "Keyboard shortcuts" row, through the
  // same kind of shared request settings uses.
  let shortcutsHelpOpen = $state(false);
  let lastHandledShortcutsHelpRequest = 0;
  $effect(() => {
    const { generation } = getShortcutsHelpRequest();
    if (generation === lastHandledShortcutsHelpRequest) return;
    lastHandledShortcutsHelpRequest = generation;
    shortcutsHelpOpen = true;
  });

  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const match = matchShortcut(event, "global", {
      typing: isTypingTarget(event.target),
      dialogOpen: isDialogOpen(),
      readonly: false,
      selection: { nodes: 0, notes: 0, primaryNode: false },
    });
    if (match?.id !== "help.open") return;
    event.preventDefault();
    shortcutsHelpOpen = true;
  }

  // `isOpen` (the mobile menu) is bindable purely as a test seam: the real app
  // renders `<Navbar />` with no props and reads everything from the shared
  // ProjectState singleton below. `account` is one too: stories pass the
  // account the menu shows (null for a visitor), which also shows the menu
  // without a database-mode server.
  let {
    isOpen = $bindable(false),
    account = undefined,
  }: { isOpen?: boolean; account?: Account | null } = $props();

  // The account menu exists only where accounts do (database mode).
  const showAccount = $derived(account !== undefined || hasAccounts());

  // The project-scoped workspace links live in ../commands/workspacePages, so
  // this navbar and the command palette's "Go to …" rows are rendered from
  // one list and cannot drift apart. `href` is a thunk so `resolve` still sees
  // a literal route id (typed routes).
  const NAV_LINKS = WORKSPACE_PAGES;

  let activeProjectId = $derived(getCurrentProjectId());

  // Resolved once per project id, in one place. Calling `link.href(id)` in
  // the markup let an attribute re-run with the id already gone while the
  // `{#if activeProjectId}` around it was being torn down (leaving a project
  // through the brand link), and `resolve` threw route_param_value_invalid.
  // A page showing a past revision keeps showing it on the other pages.
  let navLinks = $derived(
    activeProjectId === null
      ? []
      : NAV_LINKS.map((link) => ({
          ...link,
          href: `${link.href(activeProjectId)}${pinSearch(projectPin.pin)}` as ResolvedPathname,
        })),
  );

  // The current page is `ink` on `sunken` (Navbar README). Modeling and
  // Inventory carry the open view / entity after their base path.
  function isCurrent(href: string): boolean {
    const path = page.url.pathname.replace(/\/$/, "");
    const base = href.replace(/\?.*$/, "").replace(/\/$/, "");
    return path === base || path.startsWith(`${base}/`);
  }
  let activeProject = $derived(getCurrentProject());

  // Magnifier for the command palette button, gear for the settings button.
  let searchIcon = $derived(resolveIcon("search"));
  let settingsIcon = $derived(resolveIcon("settings"));
  // The palette chord as this platform writes it (⌘K on Apple, Ctrl+K
  // elsewhere) — shown next to the search icon and in its tooltip.
  let paletteHint = $derived(
    paletteShortcutHint(
      typeof navigator === "undefined" ? "" : navigator.userAgent,
    ),
  );
  const closeIcon = builtin("x");
  const menuIcon = builtin("menu");

  function toggleMenu() {
    isOpen = !isOpen;
  }

  function closeMenu() {
    isOpen = false;
  }

  // Starts the drone tour: inside a project it simply plays; with no
  // project open it opens the first available one, otherwise creates the
  // bundled drone example first — then plays on arrival (the project
  // layout mounts the tour, which answers this aimed request).
  async function startTourFlow(): Promise<void> {
    const current = getCurrentProjectId();
    if (current) {
      requestTourStart(current);
      return;
    }
    const projects = await projectStore.listProjects();
    const first = projects[0];
    if (first !== undefined) {
      await goto(
        resolve(
          "/projects/[namespace]/[project]/overview",
          projectParams(first.id),
        ),
      );
      requestTourStart(first.id);
      return;
    }
    const drone = get_example_projects().find(
      (example) => example.id === "drone",
    );
    if (!drone) return;
    toastState.show("Creating a new project for the introduction", "info");
    const created = await createProjectWithFiles(drone.name, drone.files);
    await goto(
      resolve(
        "/projects/[namespace]/[project]/overview",
        projectParams(created.id),
      ),
    );
    requestTourStart(created.id);
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<header
  class="app-navbar bg-chrome text-on-chrome border-b-(length:--chrome-edge-width) border-(--chrome-edge) w-full shrink-0 z-30"
  data-tour={TOUR_TARGETS.navbar}
>
  <div
    class="navbar h-9 min-h-9 py-0 pl-2 sm:pl-4 pr-0 flex items-stretch justify-between relative"
  >
    <!-- Left section: Brand + Desktop navigation links -->
    <div class="flex items-stretch gap-2 min-w-0">
      <!-- The brand. With no project open it is the full lockup (mark +
           "Rhizome"); inside a project the wordmark gives way to the
           project's name in the same weight, so the bar says where you are
           in the slot people read first. The mark alone stays the way back
           to the projects list, still named "Rhizome" for assistive tech. -->
      <div class="flex items-stretch min-w-0">
        <a
          href={resolve("/projects")}
          class="nav-brand shrink-0"
          aria-label={activeProjectId ? "Rhizome" : undefined}
          title={activeProjectId ? "All projects" : undefined}
        >
          <LogoMark class="size-5 sm:size-6" testid="navbar-logo" />
          {#if !activeProjectId}Rhizome{/if}
        </a>
        {#if activeProject}
          <span class="nav-project" data-testid="navbar-project">
            <span class="truncate">{activeProject.name}</span>
          </span>
        {/if}
      </div>

      <!-- Desktop navigation links (positioned next to ← rhizome button).
           Each link carries its tour anchor here only (not in the mobile
           copy below): querySelector resolves the first match, so a
           duplicated anchor would spotlight the hidden desktop link on
           mobile. -->
      <div class="hidden md:flex items-stretch shrink-0">
        {#each navLinks as link (link.label)}
          <a
            href={link.href}
            data-tour={link.tour}
            class="nav-link"
            aria-current={isCurrent(link.href) ? "page" : undefined}
          >
            {link.label}
          </a>
        {/each}
      </div>
    </div>

    <!-- Right section: Desktop controls, Mobile hamburger button -->
    <div class="ml-auto flex items-stretch shrink-0">
      <!-- Desktop controls: palette (inside a project) and settings.
           Theme and tour live in the settings modal now. -->
      <div class="hidden md:flex items-stretch">
        <!-- The palette's other way in. A shortcut nobody can discover is
             only a shortcut for the people who wrote it, so the navbar
             offers the same thing — but only inside a project, which is the
             only place the palette exists. -->
        {#if activeProjectId}
          <button
            onclick={() => activeProjectId && requestPalette(activeProjectId)}
            class="nav-cell-btn px-3"
            title="Go to file or command ({paletteHint})"
            aria-label="Open the go-to palette"
            aria-keyshortcuts={ariaKeyShortcuts("palette.open")}
            type="button"
          >
            {#if searchIcon}
              <Icon
                icon={searchIcon}
                class="w-4 h-4"
                strokeWidth={ICON_STROKE_EMPHASIS}
              />
            {/if}
            <Kbd keys={paletteHint} />
          </button>
        {/if}
        <button
          onclick={() => (settingsOpen = true)}
          class="nav-cell-btn nav-cell-btn--square w-10"
          title="Open settings"
          aria-label="Open settings"
          type="button"
        >
          {#if settingsIcon}
            <Icon
              icon={settingsIcon}
              class="w-4 h-4"
              strokeWidth={ICON_STROKE_EMPHASIS}
            />
          {/if}
        </button>
      </div>

      <!-- Who you are (database mode), on every width. -->
      {#if showAccount}
        {#if (account ?? getAccount()) !== null && hasAccounts()}
          <InboxBell />
        {/if}
        <AccountMenu {account} />
      {/if}

      <!-- Mobile hamburger button -->
      <button
        type="button"
        class="nav-cell-btn nav-cell-btn--square md:hidden"
        onclick={toggleMenu}
        aria-label="Toggle navigation menu"
        aria-expanded={isOpen}
      >
        <Icon icon={isOpen ? closeIcon : menuIcon} class="h-4 w-4" />
      </button>
    </div>
  </div>

  <!-- Mobile expandable vertical menu -->
  {#if isOpen}
    <nav
      class="md:hidden border-t border-base-300 bg-base-100 p-3 flex flex-col gap-2 shadow-(--shadow-overlay)"
    >
      {#if activeProjectId}
        <div class="flex flex-col gap-1">
          {#each navLinks as link (link.label)}
            <a
              href={link.href}
              class="nav-link w-full"
              aria-current={isCurrent(link.href) ? "page" : undefined}
              onclick={closeMenu}
            >
              {#if link.icon}
                <Icon icon={link.icon} class="w-4 h-4 shrink-0" />
              {/if}
              {link.label}
            </a>
          {/each}
        </div>
        <div class="divider my-1"></div>
      {/if}

      <!-- Theme and tour live in the settings modal now. -->
      <button
        type="button"
        class="nav-link w-full"
        onclick={() => {
          closeMenu();
          settingsOpen = true;
        }}
      >
        {#if settingsIcon}
          <Icon icon={settingsIcon} class="w-4 h-4 shrink-0" />
        {/if}
        Settings
      </button>
    </nav>
  {/if}
  <ShortcutsHelpModal
    open={shortcutsHelpOpen}
    onclose={() => (shortcutsHelpOpen = false)}
  />
  <SettingsModal
    open={settingsOpen}
    onclose={() => (settingsOpen = false)}
    onstarttour={() => {
      settingsOpen = false;
      void startTourFlow();
    }}
  />
</header>

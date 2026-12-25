<script lang="ts">
  import Kbd from "./Kbd.svelte";
  import Icon from "./Icon.svelte";
  import { page } from "$app/state";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import {
    getCurrentProject,
    getCurrentProjectId,
  } from "../ProjectState.svelte";
  import { builtin, resolveIcon, ICON_STROKE_EMPHASIS } from "../iconHelper";
  import { TOUR_TARGETS } from "../tour/tourTargets";
  import { WORKSPACE_PAGES } from "../commands/workspacePages";
  import { requestPalette } from "../commands/paletteRequest.svelte";
  import { paletteShortcutHint } from "./palette/commandPalette";
  import {
    ariaKeyShortcuts,
    isDialogOpen,
    isTypingTarget,
    matchShortcut,
  } from "../shortcuts/registry";
  import { getShortcutsHelpRequest } from "../commands/shortcutsHelpRequest.svelte";
  import LogoMark from "./LogoMark.svelte";
  import ShortcutsHelpModal from "./ShortcutsHelpModal.svelte";
  import AccountMenu from "./account/AccountMenu.svelte";
  import InboxBell from "./threads/InboxBell.svelte";
  import PresenceAvatars from "./PresenceAvatars.svelte";
  import { projectParams } from "../vfs/projectId";
  import { getAccount, hasAccounts } from "../account/accountState.svelte";
  import type { Account } from "../account/account";
  import { pinSearch } from "../history/history";
  import { projectPin } from "../history/pin.svelte";

  // The keyboard shortcuts help: opened by `?` anywhere (registry:
  // help.open) or by the palette's "Keyboard shortcuts" row, through a shared request.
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
  // supplies the sidebar controls and reads project state from the shared
  // ProjectState singleton below. `account` is one too: stories pass the
  // account the menu shows (null for a visitor), which also shows the menu
  // without a database-mode server.
  let {
    isOpen = $bindable(false),
    sidebarOpen = false,
    toggleSidebar,
    account = undefined,
  }: {
    sidebarOpen?: boolean;
    toggleSidebar?: () => void;
    isOpen?: boolean;
    account?: Account | null;
  } = $props();

  // The account menu exists only where accounts do (database mode).
  const showAccount = $derived(account !== undefined || hasAccounts());

  let activeProjectId = $derived(getCurrentProjectId());

  // Resolved once per project id, in one place. Calling `link.href(id)` in
  // the markup let an attribute re-run with the id already gone while the
  // `{#if activeProjectId}` around it was being torn down (leaving a project
  // through the brand link), and `resolve` threw route_param_value_invalid.
  // A page showing a past revision keeps showing it on the other pages.
  let navLinks = $derived(
    activeProjectId === null
      ? []
      : WORKSPACE_PAGES.map((link) => ({
          ...link,
          href: `${link.href(activeProjectId)}${pinSearch(projectPin.pin)}` as ResolvedPathname,
        })),
  );

  const overview = $derived(navLinks.find((link) => link.id === "overview"));

  // The current page is `ink` on `sunken` (Navbar README). Modeling and
  // Inventory carry the open view / entity after their base path.
  function isCurrent(href: string): boolean {
    const path = page.url.pathname.replace(/\/$/, "");
    const base = href.replace(/\?.*$/, "").replace(/\/$/, "");
    return path === base || path.startsWith(`${base}/`);
  }
  let activeProject = $derived(getCurrentProject());

  let searchIcon = $derived(resolveIcon("search"));
  // The palette chord as this platform writes it (⌘K on Apple, Ctrl+K
  // elsewhere) — shown next to the search icon and in its tooltip.
  let paletteHint = $derived(
    paletteShortcutHint(
      typeof navigator === "undefined" ? "" : navigator.userAgent,
    ),
  );
  const closeIcon = builtin("x");
  const historyIcon = builtin("rotate-ccw-clock");
  const threadsIcon = builtin("messages-square");

  // History and Threads are database mode only (every revision and baseline;
  // every discussion on the project's views). Resolved once per project id,
  // like `navLinks`.
  let projectTools = $derived(
    activeProjectId === null || !hasAccounts()
      ? []
      : [
          {
            label: "History",
            icon: historyIcon,
            href: `${resolve("/projects/[namespace]/[project]/history", projectParams(activeProjectId))}${pinSearch(projectPin.pin)}` as ResolvedPathname,
          },
          {
            label: "Threads",
            icon: threadsIcon,
            href: `${resolve("/projects/[namespace]/[project]/threads", projectParams(activeProjectId))}${pinSearch(projectPin.pin)}` as ResolvedPathname,
          },
        ],
  );
  const menuIcon = builtin("menu");

  let sidebarLabel = $derived(
    sidebarOpen ? "Collapse sidebar" : "Expand sidebar",
  );

  function toggleMenu() {
    if (sidebarOpen) toggleSidebar?.();
    isOpen = !isOpen;
  }

  function closeMenu() {
    isOpen = false;
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<header
  class="app-navbar bg-chrome text-on-chrome border-b-(length:--chrome-edge-width) border-(--chrome-edge) relative w-full shrink-0 z-30"
  data-tour={TOUR_TARGETS.navbar}
>
  <div
    class="navbar h-9 min-h-9 py-0 px-0 flex items-stretch justify-between relative"
  >
    <!-- Left section: Brand + Desktop navigation links -->
    <div class="flex items-stretch gap-2 min-w-0">
      <button
        id="sidebar-toggle"
        type="button"
        class="nav-cell-btn px-2"
        aria-label={sidebarLabel}
        title={sidebarLabel}
        aria-expanded={sidebarOpen}
        aria-controls="application-sidebar"
        onclick={() => {
          closeMenu();
          toggleSidebar?.();
        }}
      >
        <Icon
          icon={builtin(sidebarOpen ? "panel-left-close" : "panel-left-open")}
          class="size-4"
          strokeWidth={ICON_STROKE_EMPHASIS}
        />
      </button>
      <!-- The brand. With no project open it is the full lockup (mark +
           "Rhizome"); inside a project the wordmark gives way to the
           project's name in the same weight, so the bar says where you are
           in the slot people read first. The mark alone stays the way back
           home, still named "Rhizome" for assistive tech. -->
      <div class="flex items-stretch min-w-0">
        <a
          href={resolve("/")}
          class="nav-brand shrink-0"
          aria-label={activeProjectId ? "Rhizome" : undefined}
          title="Home"
        >
          <LogoMark class="size-5 sm:size-6" testid="navbar-logo" />
          {#if !activeProjectId}Rhizome{/if}
        </a>
        {#if activeProject && overview}
          <a
            href={overview.href}
            class="nav-project"
            data-testid="navbar-project"
            title="Project overview"
            onclick={closeMenu}
          >
            <span class="truncate">{activeProject.name}</span>
          </a>
        {/if}
      </div>

      <!-- Desktop navigation links (positioned next to ← rhizome button).
           Each link carries its tour anchor here only (not in the mobile
           copy below): querySelector resolves the first match, so a
           duplicated anchor would spotlight the hidden desktop link on
           mobile. -->
      <div class="hidden xl:flex items-stretch shrink-0">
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
      <!-- Who else has the project open. -->
      {#if activeProjectId}
        <PresenceAvatars />
      {/if}
      {#each projectTools as tool (tool.label)}
        <a
          href={tool.href}
          class="nav-cell-btn px-2.5"
          title={tool.label}
          aria-label={tool.label}
          aria-current={isCurrent(tool.href) ? "page" : undefined}
        >
          <Icon
            icon={tool.icon}
            class="size-4"
            strokeWidth={ICON_STROKE_EMPHASIS}
          />
        </a>
      {/each}
      {#if hasAccounts() && (account ?? getAccount()) !== null}
        <InboxBell />
      {/if}

      <div class="hidden lg:flex items-stretch">
        <button
          onclick={() => requestPalette(activeProject?.id ?? null)}
          class="nav-cell-btn px-3"
          title={activeProject
            ? `Go to file or command (${paletteHint})`
            : `Search projects and commands (${paletteHint})`}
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
      </div>

      <!-- Who you are (database mode), on every width. -->
      {#if showAccount}
        <AccountMenu {account} />
      {/if}

      {#if activeProjectId}
        <button
          type="button"
          class="nav-cell-btn nav-cell-btn--square xl:hidden"
          data-tour={TOUR_TARGETS.navMenu}
          onclick={toggleMenu}
          aria-label="Toggle navigation menu"
          title="Toggle navigation menu"
          aria-expanded={isOpen}
        >
          <Icon icon={isOpen ? closeIcon : menuIcon} class="h-4 w-4" />
        </button>
      {/if}
    </div>
  </div>

  <!-- Mobile vertical menu: overlay the page instead of resizing it. -->
  {#if isOpen}
    <nav
      class="absolute inset-x-0 top-full xl:hidden border-t border-base-300 bg-base-100 p-3 flex flex-col gap-2 shadow-(--shadow-overlay)"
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
      {/if}
    </nav>
  {/if}
  <ShortcutsHelpModal
    open={shortcutsHelpOpen}
    onclose={() => (shortcutsHelpOpen = false)}
  />
</header>

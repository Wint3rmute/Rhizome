<script lang="ts">
  import { page } from "$app/state";
  import { resolve } from "$app/paths";
  import type { Account } from "../account/account";
  import { getAccount, hasAccounts } from "../account/accountState.svelte";
  import { getCurrentProject } from "../ProjectState.svelte";
  import { applicationSections } from "./applicationNavigation";
  import Icon from "./Icon.svelte";
  import { builtin } from "../iconHelper";

  let { account }: { account?: Account | null } = $props();
  let viewer = $derived(account === undefined ? getAccount() : account);
  let sections = $derived(
    applicationSections(account !== undefined || hasAccounts(), viewer),
  );
  let project = $derived(getCurrentProject());
  let path = $derived(page.url.pathname.replace(/\/$/, ""));
  function current(href: string) {
    if (page.params.project) return undefined;
    if (path === href.replace(/\/$/, "")) return "page";
    if (page.params.handle && href === resolve("/groups")) return "location";
    if (
      page.params.namespace &&
      href === resolve("/projects") &&
      page.params.namespace !== viewer?.handle
    )
      return "location";
    return undefined;
  }
</script>

<nav
  id="application-sidebar"
  aria-label="Application"
  class="w-56 max-w-[85vw] shrink-0 overflow-y-auto bg-base-100 border-r border-line py-3 space-y-3 max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-20 max-lg:shadow-(--shadow-overlay)"
>
  {#if project}
    <div class="flex items-center gap-2 px-4 pb-3 border-b border-line">
      <Icon icon={builtin("folder-open")} class="size-4 shrink-0" />
      <span class="truncate font-mono text-sm" title={project.name}>
        {project.name}
      </span>
    </div>
  {/if}
  {#each sections as section (section.label)}
    <div>
      <div class="px-4 py-1 font-mono text-label text-muted">
        {section.label}
      </div>
      <ul class="menu w-full px-1 py-0 shadow-none bg-transparent">
        {#each section.links as item (item.href)}
          {@const active = current(item.href)}
          <li>
            <a
              href={item.href}
              aria-current={active}
              class:menu-active={!!active}
            >
              <Icon icon={item.icon} class="size-4" />
              {item.label}
            </a>
          </li>
        {/each}
      </ul>
    </div>
  {/each}
</nav>

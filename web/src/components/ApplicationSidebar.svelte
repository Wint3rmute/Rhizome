<script lang="ts">
  import { page } from "$app/state";
  import { resolve } from "$app/paths";
  import type { Account } from "../account/account";
  import { getAccount, hasAccounts } from "../account/accountState.svelte";
  import { applicationSections } from "./applicationNavigation";
  import Icon from "./Icon.svelte";

  let { account }: { account?: Account | null } = $props();
  let viewer = $derived(account === undefined ? getAccount() : account);
  let sections = $derived(
    applicationSections(account !== undefined || hasAccounts(), viewer),
  );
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
  class="w-56 max-w-[85vw] min-h-full bg-base-100 border-r border-line py-3 space-y-3"
>
  {#each sections as section (section.label)}
    <div>
      <div class="px-4 py-1 font-mono text-label text-muted">
        {section.label}
      </div>
      <ul class="menu w-full px-1 py-0 shadow-none bg-transparent">
        {#each section.links as item (item.href)}
          {const active = $derived(current(item.href))}
          <li>
            <a
              href={item.href}
              aria-current={active}
              class={[!!active && "menu-active"]}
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

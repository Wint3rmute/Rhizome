<script lang="ts">
  import { getAccount } from "../../account/accountState.svelte";
  import { adminPages } from "../../components/applicationNavigation";
  import Icon from "../../components/Icon.svelte";
  import { builtin } from "../../iconHelper";

  const pages = adminPages();
</script>

<svelte:head><title>Rhizome: Admin area</title></svelte:head>

<div class="flex-1 overflow-y-auto">
  <div
    data-testid="admin-area"
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6"
  >
    <h1 class="text-2xl font-semibold">Admin area</h1>
    {#if getAccount()?.isAdmin}
      <ul class="list border-y border-line">
        {#each pages as item (item.href)}
          <li>
            <a class="list-row items-center hover:bg-sunken" href={item.href}>
              <Icon icon={item.icon} class="size-4" />
              <div>
                <span class="font-semibold">{item.label}</span>
                <p class="text-sm text-muted">{item.description}</p>
              </div>
              <Icon icon={builtin("chevron-right")} class="size-4" />
            </a>
          </li>
        {/each}
      </ul>
    {:else}
      <div role="alert" class="alert">
        Only administrators can access this area.
      </div>
    {/if}
  </div>
</div>

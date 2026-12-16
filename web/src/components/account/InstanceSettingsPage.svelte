<script lang="ts">
  import PageTrail from "../PageTrail.svelte";
  import { resolve } from "$app/paths";
  import { toastState } from "../../ToastState.svelte";
  import { getAccount } from "../../account/accountState.svelte";
  import type { Account } from "../../account/account";
  import { EmbedLinksClient, type InstanceSettings } from "../../embeds/embeds";

  // `/admin/settings`: what an admin changes without a redeploy (proposal
  // 0007). So far the switch that turns embed links off: off, every embed
  // link stops working and none can be made; on again, they work again.
  interface Props {
    /** Talks to the server. */
    client?: EmbedLinksClient;
    /** The settings shown first. Absent: read from the server. */
    settings?: InstanceSettings | null;
    /** Who is looking. Absent: the signed-in account. */
    me?: Account | null;
  }

  let {
    client = new EmbedLinksClient(),
    settings = null,
    me = undefined,
  }: Props = $props();

  let viewer = $derived(me === undefined ? getAccount() : me);
  // svelte-ignore state_referenced_locally
  let current = $state<InstanceSettings | null>(settings);
  let busy = $state(false);

  function reason(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  $effect(() => {
    if (settings !== null || viewer?.isAdmin !== true) return;
    client
      .settings()
      .then((read) => (current = read))
      .catch((error: unknown) => {
        toastState.show(
          `Could not read the settings: ${reason(error)}`,
          "error",
        );
      });
  });

  async function setEmbedLinks(on: boolean): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      current = await client.updateSettings({ embedLinks: on });
      toastState.show(
        on ? "Embed links are on." : "Embed links are off.",
        "success",
      );
    } catch (error) {
      toastState.show(
        `Could not change the settings: ${reason(error)}`,
        "error",
      );
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex-1 h-full w-full bg-base-100 overflow-y-auto">
  <div
    class="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid="instance-settings-page"
  >
    <PageTrail
      href={resolve("/admin")}
      parent="Admin area"
      current="Instance settings"
    />
    <h1 class="text-2xl font-semibold text-base-content">Instance settings</h1>
    {#if viewer?.isAdmin !== true}
      <div role="alert" class="alert">Only admins can change the settings.</div>
    {:else if current === null}
      <p class="text-base-content/60">Loading…</p>
    {:else}
      <div class="card bg-base-200 p-4">
        <label class="flex items-start gap-4 cursor-pointer">
          <div class="flex-1">
            <span class="font-semibold">Embed links</span>
            <p class="text-sm text-base-content/70 mt-1">
              Editors can make links that show one view of a project to anyone
              who has them, for example in an iframe on a Confluence page. Off,
              every embed link stops working and no new ones can be made; turned
              on again, they work again.
            </p>
          </div>
          <input
            type="checkbox"
            class="toggle toggle-primary mt-1"
            checked={current.embedLinks}
            disabled={busy}
            aria-label="Embed links"
            onchange={(event) => setEmbedLinks(event.currentTarget.checked)}
          />
        </label>
      </div>
    {/if}
  </div>
</div>

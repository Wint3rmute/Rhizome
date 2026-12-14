<script lang="ts">
  import { goto } from "$app/navigation";
  import type { ResolvedPathname } from "$app/types";
  import { page } from "$app/state";
  import Icon from "../Icon.svelte";
  import { builtin } from "../../iconHelper";
  import { toastState } from "../../ToastState.svelte";
  import { projectLock } from "../../collab/projectLock.svelte";
  import { actorName, when } from "../../account/activityText";
  import {
    type Baseline,
    HistoryClient,
    latestHref,
    type Pin,
    type Revision,
    revisionLabel,
  } from "../../history/history";

  // Above every project page pinned to a past state (`?revision=` or
  // `?baseline=`): says which state the page shows, that it is read-only,
  // and offers the way back to the latest and, for Editors, restoring it.
  interface Props {
    projectId: string;
    pin: Pin;
    /** Talks to the server; a browser client by default. */
    client?: HistoryClient;
    /** Whether the caller may restore: Editors and Owners by default. */
    canRestore?: boolean;
  }

  let {
    projectId,
    pin,
    client = new HistoryClient(),
    canRestore = projectLock.role === "editor" || projectLock.role === "owner",
  }: Props = $props();

  const historyIcon = builtin("rotate-ccw-clock");

  let revision = $state<Revision | null>(null);
  let baseline = $state<Baseline | null>(null);
  let failed = $state(false);
  let restoring = $state(false);

  /** The revision the pin shows, once known. */
  let number = $derived(
    pin.kind === "revision" ? pin.revision : (baseline?.revision ?? null),
  );

  $effect(() => {
    const id = projectId;
    const current = pin;
    let cancelled = false;
    void (async () => {
      try {
        let target = current.kind === "revision" ? current.revision : null;
        if (current.kind === "baseline") {
          const found = (await client.baselines(id)).find(
            (candidate) => candidate.slug === current.slug,
          );
          if (cancelled) return;
          baseline = found ?? null;
          target = found?.revision ?? null;
        }
        if (target === null) {
          failed = true;
          return;
        }
        const page = await client.revisions(id, {
          before: target + 1,
          limit: 1,
        });
        if (cancelled) return;
        revision = page.revisions.find((r) => r.number === target) ?? null;
        failed = revision === null;
      } catch {
        if (!cancelled) failed = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  let latest = $derived(latestHref(page.url) as ResolvedPathname);

  async function restore(): Promise<void> {
    if (number === null) return;
    restoring = true;
    try {
      const version = await client.restore(projectId, number);
      toastState.show(
        `Restored revision ${String(number)} as revision ${version}`,
        "success",
      );
      await goto(latest);
    } catch (error) {
      toastState.show(
        `Could not restore: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    } finally {
      restoring = false;
    }
  }
</script>

<div
  role="status"
  class="alert alert-info alert-soft rounded-none border-x-0 border-t-0 px-4 py-2 text-sm"
  data-testid="past-state-banner"
>
  <Icon icon={historyIcon} class="h-4 w-4 shrink-0" />
  <div class="min-w-0 flex-1">
    <p class="font-semibold" data-testid="past-state-title">
      {#if pin.kind === "baseline"}
        Baseline {baseline?.name ?? pin.slug}{number === null
          ? ""
          : ` · revision ${String(number)}`}
      {:else}
        Revision {pin.revision}
      {/if}
      <span class="font-normal text-base-content/70">· read-only</span>
    </p>
    {#if revision !== null}
      <p class="truncate text-base-content/80">
        {revisionLabel(revision)} · {actorName(
          revision.author,
          revision.via,
          revision.agent ? revision.client : null,
        )}, {when(revision.createdAt)}
      </p>
    {:else if failed}
      <p class="text-base-content/80">
        This state could not be found in the project's history.
      </p>
    {/if}
  </div>
  <div class="flex shrink-0 gap-2">
    {#if canRestore && number !== null}
      <button
        class="btn btn-sm btn-outline"
        disabled={restoring}
        onclick={restore}
        data-testid="past-state-restore"
      >
        Restore
      </button>
    {/if}
    <a class="btn btn-sm btn-primary" href={latest}>Back to latest</a>
  </div>
</div>

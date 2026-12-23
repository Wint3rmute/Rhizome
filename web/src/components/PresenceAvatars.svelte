<script lang="ts">
  // Who else has the open project open (Live sync 7), as overlapping
  // initials in the navbar, the way office suites show co-authors: one
  // avatar per person, never yourself, a ring on whoever holds the lock,
  // dimmed while all their tabs are in the background. Past three it shows
  // "+N"; a click lists everyone with what they have open.
  import {
    projectLock,
    type ProjectViewer,
  } from "../collab/projectLock.svelte";
  import { avatarColor, initials, viewerTitle } from "./presence";

  interface Props {
    /** The people to show; the live list by default (stories pass one). */
    viewers?: ProjectViewer[];
  }

  let { viewers }: Props = $props();

  /** Avatars shown before the rest collapse into "+N". */
  const SHOWN = 3;

  const people = $derived(viewers ?? projectLock.viewers);
  const shown = $derived(people.slice(0, SHOWN));
  const extra = $derived(people.length - shown.length);
  const label = $derived(
    people.length === 1
      ? `Also viewing: ${people[0]?.name ?? ""}`
      : `Also viewing: ${String(people.length)} people`,
  );
</script>

<!-- One initials circle on a solid disc of the page colour, which cuts it
     out of the circle under it (also when it is dimmed); a ring around the
     disc marks the lock holder. -->
{#snippet circle(
  text: string,
  color: string,
  holding: boolean,
  dimmed: boolean,
)}
  <span
    class={[
      "flex shrink-0 rounded-full bg-base-100 p-0.5",
      holding && "ring-2",
      holding && "ring-primary",
    ]}
  >
    <span
      class={[
        `flex size-6 items-center justify-center rounded-full text-[10px] font-semibold ${color}`,
        dimmed && "opacity-40",
      ]}
    >
      {text}
    </span>
  </span>
{/snippet}

{#if people.length > 0}
  <div class="dropdown dropdown-end flex items-stretch" data-testid="presence">
    <div
      tabindex="0"
      role="button"
      class="nav-cell-btn px-2"
      aria-label={label}
      title={label}
    >
      <div class="flex items-center -space-x-1.5">
        {#each shown as viewer, index (index)}
          <span
            class="flex"
            title={viewerTitle(viewer)}
            data-testid="presence-avatar"
            data-holding={viewer.holding}
            data-hidden={viewer.hidden}
          >
            {@render circle(
              initials(viewer.name),
              avatarColor(viewer.name),
              viewer.holding,
              viewer.hidden,
            )}
          </span>
        {/each}
        {#if extra > 0}
          <span class="flex" data-testid="presence-more">
            {@render circle(
              `+${String(extra)}`,
              "bg-neutral text-neutral-content",
              false,
              false,
            )}
          </span>
        {/if}
      </div>
    </div>
    <div
      tabindex="-1"
      class="dropdown-content z-50 mt-1 w-72 rounded-box border border-base-300 bg-base-100 p-2 shadow-(--shadow-overlay)"
      data-testid="presence-list"
    >
      <p class="px-2 pb-1 text-xs font-semibold text-base-content/60">
        Also viewing
      </p>
      <ul class="flex flex-col">
        {#each people as viewer, index (index)}
          <li
            class={[
              "flex items-center gap-2 rounded-field px-2 py-1",
              viewer.hidden && "opacity-60",
            ]}
            data-testid="presence-row"
          >
            {@render circle(
              initials(viewer.name),
              avatarColor(viewer.name),
              viewer.holding,
              false,
            )}
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1 text-sm">
                <span class="truncate">{viewer.name}</span>
                {#if viewer.guest}
                  <span class="badge badge-ghost badge-xs">guest</span>
                {/if}
              </div>
              <div class="truncate text-xs text-base-content/60">
                {viewer.view ?? "Viewing"}
              </div>
            </div>
            {#if viewer.holding}
              <span class="badge badge-primary badge-xs">Editing</span>
            {:else if viewer.hidden}
              <span class="badge badge-ghost badge-xs">Away</span>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  </div>
{/if}

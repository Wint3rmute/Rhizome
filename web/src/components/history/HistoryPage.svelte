<script lang="ts">
  import PageShell from "../PageShell.svelte";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import Icon from "../Icon.svelte";
  import EmptyState from "../EmptyState.svelte";
  import { builtin } from "../../iconHelper";
  import { dialogState } from "../../DialogState.svelte";
  import { toastState } from "../../ToastState.svelte";
  import {
    actorName,
    describeSession,
    sessionIcon,
    when,
  } from "../../account/activityText";
  import AccordionItem from "../AccordionItem.svelte";
  import ChangeList from "./ChangeList.svelte";
  import {
    type Baseline,
    compareQuery,
    groupRevisions,
    HistoryClient,
    pinQuery,
    type Pin,
    type Revision,
    type RevisionGroup,
    revisionFiles,
    revisionLabel,
  } from "../../history/history";
  import {
    countChanges,
    describeChange,
    summarizeDiff,
    totalChanges,
  } from "../../history/modelDiff";
  import { projectParams } from "../../vfs/projectId";
  import type { Role } from "../../vfs/types";

  // `/projects/<namespace>/<slug>/history` (database mode): every save,
  // newest first, grouped into editing sessions, with the project's
  // baselines as markers. Any revision or baseline opens read-only on every
  // page, compares against the latest or a baseline on Code, and Editors
  // restore revisions and create baselines; Owners delete baselines.
  interface Props {
    projectId: string;
    /** The caller's role; null where nobody has one (no accounts). */
    role: Role | null;
    /** Whether this server keeps history (database mode). */
    available?: boolean;
    /** Talks to the server; a browser client by default. */
    client?: HistoryClient;
  }

  let {
    projectId,
    role,
    available = true,
    client = new HistoryClient(),
  }: Props = $props();

  const baselineIcon = builtin("flag");
  const historyIcon = builtin("rotate-ccw-clock");
  const moreIcon = builtin("ellipsis");

  let revisions = $state<Revision[]>([]);
  let baselines = $state<Baseline[]>([]);
  let next = $state<number | null>(null);
  let loading = $state(true);
  let failed = $state(false);
  let busy = $state(false);

  let edits = $derived(role === "editor" || role === "owner");
  let owns = $derived(role === "owner");

  /** Whether a revision's ⋯ menu would hold anything at all. */
  function hasMenu(revision: number): boolean {
    return revision !== head || baselines.length > 0 || edits;
  }
  let groups = $derived(groupRevisions(revisions));
  let head = $derived(revisions[0]?.number ?? null);

  // The baseline form: open for one revision (null: closed).
  let baselineAt = $state<number | null>(null);
  let baselineName = $state("");
  let baselineDescription = $state("");

  async function load(): Promise<void> {
    try {
      const [page, pinned] = await Promise.all([
        client.revisions(projectId),
        client.baselines(projectId),
      ]);
      revisions = page.revisions;
      next = page.next;
      baselines = pinned;
      failed = false;
    } catch {
      failed = true;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void projectId;
    if (!available) return;
    void load();
  });

  async function showOlder(): Promise<void> {
    if (next === null) return;
    busy = true;
    try {
      const page = await client.revisions(projectId, { before: next });
      revisions = [...revisions, ...page.revisions];
      next = page.next;
    } catch {
      toastState.show("Could not load older revisions", "error");
    } finally {
      busy = false;
    }
  }

  /** Runs `work`, toasting why it failed. */
  async function run(what: string, work: () => Promise<void>): Promise<void> {
    busy = true;
    try {
      await work();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      toastState.show(`Could not ${what}: ${reason}`, "error");
    } finally {
      busy = false;
    }
  }

  async function restore(revision: Revision): Promise<void> {
    await run(`restore revision ${String(revision.number)}`, async () => {
      const version = await client.restore(projectId, revision.number);
      toastState.show(
        `Restored revision ${String(revision.number)} as revision ${version}`,
        "success",
      );
      await load();
    });
  }

  function openBaselineForm(revision: number): void {
    baselineAt = revision;
    baselineName = "";
    baselineDescription = "";
  }

  async function createBaseline(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const revision = baselineAt;
    if (revision === null) return;
    await run("create the baseline", async () => {
      const created = await client.createBaseline(projectId, {
        name: baselineName,
        description: baselineDescription,
        revision,
      });
      toastState.show(`Created the baseline ${created.name}`, "success");
      baselineAt = null;
      baselines = await client.baselines(projectId);
    });
  }

  async function deleteBaseline(baseline: Baseline): Promise<void> {
    const confirmed = await dialogState.confirm({
      title: "Delete baseline",
      message: `Delete the baseline "${baseline.name}"? Revision ${String(baseline.revision)} stays in the history.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    await run(`delete ${baseline.name}`, async () => {
      await client.deleteBaseline(projectId, baseline.slug);
      baselines = baselines.filter((b) => b.slug !== baseline.slug);
    });
  }

  /** Overview of the project at `pin`. */
  function viewHref(pin: Pin): ResolvedPathname {
    const overview = resolve(
      "/projects/[namespace]/[project]/overview",
      projectParams(projectId),
    );
    return `${overview}?${pinQuery(pin)}` as ResolvedPathname;
  }

  /** Code comparing `against` with `shown` (the latest when null). */
  function compareHref(
    against: Pin,
    shown: Pin | null = null,
  ): ResolvedPathname {
    const code = resolve(
      "/projects/[namespace]/[project]/code",
      projectParams(projectId),
    );
    const query = [pinQuery(shown), compareQuery(against)].filter(
      (part) => part !== "",
    );
    return `${code}?${query.join("&")}` as ResolvedPathname;
  }

  /** The revision `number` as a pin, or null for the newest. */
  function shownPin(number: number): Pin | null {
    return number === head ? null : { kind: "revision", revision: number };
  }

  /** The baselines pinned to revision `number`. */
  function markersOf(number: number): Baseline[] {
    return baselines.filter((baseline) => baseline.revision === number);
  }

  /** The accordion's name: opening one editing session closes the others. */
  const accordion = $props.id();

  /** An editing session's revisions, summed up for its collapsed row. */
  function sessionOf(group: RevisionGroup) {
    const counts = countChanges({
      comparable: true,
      changes: group.revisions.flatMap((r) => r.modelDiff.changes),
    });
    const created = group.revisions.some((r) => r.number === 1);
    return { created, changes: counts, saves: group.revisions.length };
  }

  /** "main.hcl changed, views/a.hcl added". */
  function filesText(revision: Revision): string {
    const files = revisionFiles(revision);
    return [
      ...files.added.map((path) => `${path} added`),
      ...files.changed.map((path) => `${path} changed`),
      ...files.removed.map((path) => `${path} removed`),
    ].join(", ");
  }
</script>

<PageShell testid="history-page">
  <div>
    <h1 class="text-2xl font-semibold text-base-content">History</h1>
    <p class="text-sm text-base-content/60 mt-1 font-mono">{projectId}</p>
  </div>

  {#if !available}
    <EmptyState
      icon={historyIcon}
      title="No history here"
      description="Projects keep their history on a Rhizome server in database mode."
    />
  {:else if loading}
    <p class="text-base-content/60">Loading…</p>
  {:else if failed}
    <div role="alert" class="alert">The history could not be loaded.</div>
  {:else}
    {#if baselineAt !== null}
      <form
        class="card bg-base-200 p-4 flex flex-col gap-3"
        onsubmit={createBaseline}
        data-testid="baseline-form"
      >
        <h2 class="font-semibold">
          New baseline at revision {baselineAt}
        </h2>
        <label class="form-control">
          <span class="label-text text-sm mb-1">Name</span>
          <input
            class="input input-sm w-full"
            bind:value={baselineName}
            placeholder="PDR"
            maxlength="100"
            required
          />
        </label>
        <label class="form-control">
          <span class="label-text text-sm mb-1">Description</span>
          <textarea
            class="textarea textarea-sm w-full"
            bind:value={baselineDescription}
            placeholder="What was reviewed"
            maxlength="2000"
            rows="2"></textarea>
        </label>
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onclick={() => (baselineAt = null)}
          >
            Cancel
          </button>
          <button type="submit" class="btn btn-primary btn-sm" disabled={busy}>
            Create baseline
          </button>
        </div>
      </form>
    {/if}

    <section class="space-y-3" aria-labelledby="baselines-title">
      <div class="flex items-center justify-between gap-2">
        <h2 id="baselines-title" class="text-lg font-semibold">Baselines</h2>
        {#if edits && head !== null && baselineAt === null}
          <button
            class="btn btn-outline btn-sm"
            onclick={() => openBaselineForm(head ?? 1)}
          >
            <Icon icon={baselineIcon} class="h-4 w-4" />
            Baseline the latest
          </button>
        {:else if !edits}
          <span
            class="text-sm text-base-content/60"
            data-testid="baseline-viewer-note"
          >
            Only editors can create baselines
          </span>
        {/if}
      </div>
      {#if baselines.length === 0}
        <p class="text-sm text-base-content/60" data-testid="no-baselines">
          No baselines yet. A baseline names a revision, such as the one a
          design review looked at, so it can be opened and compared later.
        </p>
      {:else}
        <ul class="divide-y divide-line border-y border-line">
          {#each baselines as baseline (baseline.slug)}
            <li
              class="flex flex-wrap items-center gap-x-4 gap-y-1 py-3"
              data-testid="baseline-row"
            >
              <div class="min-w-0 basis-full sm:flex-1 sm:basis-0">
                <p class="flex items-center gap-2">
                  <Icon icon={baselineIcon} class="h-4 w-4 text-accent" />
                  <span class="font-semibold">{baseline.name}</span>
                </p>
                {#if baseline.description !== ""}
                  <p class="text-sm text-base-content/80">
                    {baseline.description}
                  </p>
                {/if}
              </div>
              <div class="flex gap-1">
                <a
                  class="btn btn-ghost btn-sm"
                  href={viewHref({ kind: "baseline", slug: baseline.slug })}
                >
                  View
                </a>
                <a
                  class="btn btn-ghost btn-sm"
                  href={compareHref({
                    kind: "baseline",
                    slug: baseline.slug,
                  })}
                >
                  Compare with latest
                </a>
                {#if owns}
                  <button
                    class="btn btn-ghost btn-sm text-error-ink"
                    disabled={busy}
                    onclick={() => void deleteBaseline(baseline)}
                  >
                    Delete
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="space-y-3" aria-labelledby="revisions-title">
      <h2 id="revisions-title" class="text-lg font-semibold">Changes</h2>
      {#if revisions.length === 0}
        <p class="text-sm text-base-content/60">Nothing has been saved yet.</p>
      {:else}
        <ol
          class="divide-y divide-line border border-line"
          data-testid="revision-groups"
        >
          {#each groups as group (group.key)}
            {const newest = $derived(group.revisions[0])}
            {const oldest = $derived(group.revisions.at(-1))}
            {#if newest !== undefined && oldest !== undefined}
              {const session = $derived(sessionOf(group))}
              <AccordionItem
                icon={sessionIcon({
                  created: session.created,
                  counts: session.changes,
                })}
                {accordion}
                testid="revision-group"
              >
                {#snippet summary()}
                  <span class="block text-sm text-base-content">
                    <span class="font-semibold">
                      {actorName(
                        newest.author,
                        newest.via,
                        newest.agent ? newest.client : null,
                      )}
                    </span>
                    {describeSession(session)}
                    {#if newest.agent}
                      <span class="badge badge-sm badge-outline ms-1">
                        agent
                      </span>
                    {/if}
                    {#if newest.number === head}
                      <span class="badge badge-sm badge-ghost ms-1">
                        latest
                      </span>
                    {/if}
                    {#each group.revisions.flatMap( (r) => markersOf(r.number) ) as marker (marker.slug)}
                      <span
                        class="badge badge-sm badge-accent badge-soft ms-1"
                        data-testid="session-marker"
                      >
                        <Icon icon={baselineIcon} class="h-3 w-3" />
                        {marker.name}
                      </span>
                    {/each}
                  </span>
                  <span class="mt-1 block text-xs text-muted tabular-nums">
                    {when(oldest.createdAt, newest.createdAt)}
                  </span>
                {/snippet}
                {#snippet details()}
                  <ul class="divide-y divide-line border-t border-line">
                    {#each group.revisions as revision (revision.number)}
                      <li
                        class="flex flex-wrap items-start gap-x-3 gap-y-1 py-2"
                        data-testid="revision-row"
                      >
                        <span
                          class="w-12 shrink-0 font-mono text-sm text-base-content/60 tabular-nums"
                        >
                          #{revision.number}
                        </span>
                        <div class="min-w-0 flex-1">
                          <p class="flex flex-wrap items-center gap-2 text-sm">
                            <span>{revisionLabel(revision)}</span>
                            {#if revision.number === head}
                              <span class="badge badge-sm badge-ghost">
                                latest
                              </span>
                            {/if}
                            {#each markersOf(revision.number) as marker (marker.slug)}
                              <span
                                class="badge badge-sm badge-accent badge-soft"
                                data-testid="baseline-marker"
                              >
                                <Icon icon={baselineIcon} class="h-3 w-3" />
                                {marker.name}
                              </span>
                            {/each}
                          </p>
                          {#if filesText(revision) !== ""}
                            <p class="truncate text-xs text-base-content/60">
                              {filesText(revision)}
                            </p>
                          {/if}
                          {#if totalChanges(countChanges(revision.modelDiff)) > 0}
                            <div
                              class="mt-1 space-y-1"
                              data-testid="model-diff"
                            >
                              <p class="text-xs text-muted">
                                Model: {summarizeDiff(revision.modelDiff)}
                              </p>
                              <ChangeList
                                lines={revision.modelDiff.changes.map(
                                  describeChange,
                                )}
                              />
                            </div>
                          {:else if !revision.modelDiff.comparable}
                            <p
                              class="text-xs text-base-content/60"
                              data-testid="model-diff-incomparable"
                            >
                              {summarizeDiff(revision.modelDiff)}
                            </p>
                          {/if}
                        </div>
                        <div class="flex items-center gap-1">
                          {#if revision.number !== head}
                            <a
                              class="btn btn-ghost btn-xs"
                              href={viewHref({
                                kind: "revision",
                                revision: revision.number,
                              })}
                            >
                              View
                            </a>
                          {/if}
                          {#if hasMenu(revision.number)}
                            <div class="dropdown dropdown-end">
                              <div
                                tabindex="0"
                                role="button"
                                class="btn btn-ghost btn-xs btn-square"
                                aria-label={`More for revision ${String(revision.number)}`}
                              >
                                <Icon icon={moreIcon} class="h-4 w-4" />
                              </div>
                              <ul
                                tabindex="-1"
                                class="dropdown-content menu menu-sm bg-base-100 rounded-box z-10 w-60 p-1 shadow"
                                data-testid="revision-menu"
                              >
                                {#if revision.number !== head}
                                  <li>
                                    <a
                                      href={compareHref({
                                        kind: "revision",
                                        revision: revision.number,
                                      })}
                                    >
                                      Compare with latest
                                    </a>
                                  </li>
                                {/if}
                                {#each baselines as baseline (baseline.slug)}
                                  <li>
                                    <a
                                      href={compareHref(
                                        {
                                          kind: "baseline",
                                          slug: baseline.slug,
                                        },
                                        shownPin(revision.number),
                                      )}
                                    >
                                      Compare with {baseline.name}
                                    </a>
                                  </li>
                                {/each}
                                {#if edits && revision.number !== head}
                                  <li>
                                    <button
                                      disabled={busy}
                                      onclick={() => void restore(revision)}
                                    >
                                      Restore this revision
                                    </button>
                                  </li>
                                {/if}
                                {#if edits}
                                  <li>
                                    <button
                                      onclick={() =>
                                        openBaselineForm(revision.number)}
                                    >
                                      Create a baseline here
                                    </button>
                                  </li>
                                {/if}
                              </ul>
                            </div>
                          {/if}
                        </div>
                      </li>
                    {/each}
                  </ul>
                {/snippet}
              </AccordionItem>
            {/if}
          {/each}
        </ol>
        {#if next !== null}
          <button
            class="btn btn-ghost btn-sm"
            disabled={busy}
            onclick={showOlder}
          >
            Show older
          </button>
        {/if}
      {/if}
    </section>
  {/if}
</PageShell>

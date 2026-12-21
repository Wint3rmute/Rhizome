<script lang="ts">
  import { projectParams } from "../../../../../vfs/projectId";
  import IconButton from "../../../../../components/IconButton.svelte";
  import { builtin } from "../../../../../iconHelper";

  const closeIcon = builtin("x");
  import { resolve } from "$app/paths";
  import { copyToClipboard } from "../../../../../clipboard";
  import EmbedLinksPanel from "../../../../../components/embeds/EmbedLinksPanel.svelte";
  import { hasAccounts } from "../../../../../account/accountState.svelte";
  import { getCurrentProject } from "../../../../../ProjectState.svelte";
  import { currentInstance } from "../../../../../instance";
  import { viewLabelOf } from "../../../../../threads/threads";

  let {
    projectId,
    diagramPath = null,
    disabled = false,
    baseUrl = null,
  }: {
    projectId: string;
    diagramPath?: string | null;
    disabled?: boolean;
    baseUrl?: string | null;
  } = $props();

  let isModalOpen = $state(false);
  let copiedType = $state<"link" | "iframe" | null>(null);

  function normalizeDiagramName(path: string | null): string {
    if (!path) return "main.hcl";
    return path;
  }

  let embedPath = $derived.by(() => {
    const norm = normalizeDiagramName(diagramPath);
    return resolve("/projects/[namespace]/[project]/embed/[...diagram]", {
      ...projectParams(projectId),
      diagram: norm,
    });
  });

  let fullEmbedUrl = $derived.by(() => {
    // baseUrl lets callers pin a deterministic origin (e.g. in Storybook, where
    // window.location.origin changes between runs and would make visual
    // regression snapshots unstable). Falls back to the real origin in browsers.
    const origin =
      baseUrl ??
      (typeof window !== "undefined" ? window.location.origin : undefined);
    if (origin === undefined) return embedPath;
    try {
      return new URL(embedPath, origin).toString();
    } catch {
      return embedPath;
    }
  });

  // Database mode: Editors make embed links, which show this view to anyone
  // who has one, also of a private project.
  let canShare = $derived.by(() => {
    const role = getCurrentProject()?.role;
    return hasAccounts() && (role === "editor" || role === "owner");
  });
  let embedLinksOn = $derived(
    currentInstance()?.features.includes("embedLinks") ?? false,
  );

  let iframeSnippet = $derived.by(() => {
    return `<iframe src="${fullEmbedUrl}" width="100%" height="500" style="border: 1px solid #ccc; border-radius: 8px;" allowfullscreen></iframe>`;
  });

  async function copy(text: string, type: "link" | "iframe"): Promise<void> {
    if (!(await copyToClipboard(text))) return;
    copiedType = type;
    setTimeout(() => {
      copiedType = null;
    }, 2000);
  }
</script>

<button
  type="button"
  class="btn btn-outline btn-sm w-full flex items-center justify-center gap-1.5"
  disabled={disabled || !diagramPath}
  onclick={() => (isModalOpen = true)}
  title="Get embed link or iframe code for this diagram"
>
  <span aria-hidden="true">🔗</span>
  <span>Embed Diagram</span>
</button>

{#if isModalOpen}
  <!-- z-40: under the app's confirm dialogs (Modal, z-50), which revoking
       an embed link opens on top of this one. -->
  <div class="modal modal-open z-40">
    <div
      class="modal-box max-w-lg bg-base-100 border border-base-300 shadow-(--shadow-overlay)"
    >
      <div
        class="flex items-center justify-between pb-2 border-b border-base-300 mb-4"
      >
        <h3 class="font-bold text-base flex items-center gap-2">
          <span>🔗</span> Embed Diagram:
          <span class="font-mono text-primary text-sm">
            {normalizeDiagramName(diagramPath)}
          </span>
        </h3>
        <IconButton
          icon={closeIcon}
          label="Close"
          size="md"
          onclick={() => (isModalOpen = false)}
        />
      </div>

      <div class="flex flex-col gap-4 text-sm">
        {#if canShare && diagramPath}
          <EmbedLinksPanel
            {projectId}
            view={viewLabelOf(diagramPath)}
            embedUrl={fullEmbedUrl}
            enabled={embedLinksOn}
          />
          <div class="divider my-0"></div>
        {/if}
        <!-- Direct URL -->
        <div class="flex flex-col gap-1.5">
          <span class="font-semibold text-xs text-base-content/70">
            Direct Embed URL
          </span>
          <div class="join w-full">
            <input
              type="text"
              readonly
              class="input input-sm join-item flex-1 font-mono text-xs bg-base-200"
              value={fullEmbedUrl}
            />
            <button
              type="button"
              class="btn btn-sm join-item {copiedType === 'link'
                ? 'btn-success'
                : 'btn-primary'}"
              onclick={() => void copy(fullEmbedUrl, "link")}
            >
              {copiedType === "link" ? "✓ Copied" : "Copy"}
            </button>
          </div>
        </div>

        <!-- iframe Snippet -->
        <div class="flex flex-col gap-1.5">
          <span class="font-semibold text-xs text-base-content/70">
            HTML &lt;iframe&gt; Embed Code
          </span>
          <textarea
            readonly
            rows="3"
            class="textarea textarea-sm w-full font-mono text-xs bg-base-200 resize-none"
            value={iframeSnippet}></textarea>
          <div class="flex justify-end">
            <button
              type="button"
              class="btn btn-sm {copiedType === 'iframe'
                ? 'btn-success'
                : 'btn-secondary'}"
              onclick={() => void copy(iframeSnippet, "iframe")}
            >
              {copiedType === "iframe"
                ? "✓ Copied Embed Code"
                : "Copy <iframe> Code"}
            </button>
          </div>
        </div>

        <!-- Preview Action -->
        <div
          class="pt-2 flex items-center justify-between border-t border-base-300"
        >
          <span class="text-xs text-base-content/60">
            Embeds are read-only with pan/zoom.
          </span>
          <a
            href={embedPath}
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-ghost btn-xs text-primary flex items-center gap-1"
          >
            <span>Preview in new tab</span>
            <span aria-hidden="true">↗</span>
          </a>
        </div>
      </div>
    </div>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="modal-backdrop" onclick={() => (isModalOpen = false)}></div>
  </div>
{/if}

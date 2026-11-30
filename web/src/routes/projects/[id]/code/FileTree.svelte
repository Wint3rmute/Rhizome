<script lang="ts">
  import Icon from "../../../../components/Icon.svelte";
  // The editor's file-tree sidebar — now a thin adapter over the reusable
  // `Tree` shell. Talks to the page only through paths (a Dirent[] listing in,
  // a selected path bound out, and callback props for the CRUD actions) — it
  // never imports ProjectFs/ProjectStore itself, so the actual fs.* calls (and
  // their error handling) stay owned by +page.svelte, matching how the rest of
  // this app keeps I/O out of presentation components.
  import type { Dirent } from "../../../../vfs/fs";
  import { buildPathTree, type PathTreeNode } from "../../../../vfs/pathTree";
  import Tree from "../../../../components/Tree.svelte";
  import type { TreeNode } from "../../../../components/treeTypes";
  import {
    builtin,
    fileCodeIcon,
    folderIcon,
    folderOpenIcon,
  } from "../../../../iconHelper";

  const newFileIcon = builtin("file-plus");
  const newFolderIcon = builtin("folder-plus");
  const renameIcon = builtin("pencil");
  const deleteIcon = builtin("trash");

  let {
    entries,
    selectedPath = $bindable(),
    oncreatefile,
    oncreatedirectory,
    onrename,
    ondelete,
  }: {
    entries: Dirent[];
    selectedPath: string | null;
    /**
     * `parentPath` is "" for the project root. Pass `undefined` (e.g. when
     * read-only) to hide the corresponding buttons.
     */
    oncreatefile?: ((parentPath: string) => void) | undefined;
    /** `parentPath` is "" for the project root. */
    oncreatedirectory?: ((parentPath: string) => void) | undefined;
    onrename?: ((path: string) => void) | undefined;
    ondelete?: ((path: string) => void) | undefined;
  } = $props();

  // Shallow-adapt the path tree built by buildPathTree into the shell's
  // generic TreeNode[] shape. `id` is the entry's full path (unique across the
  // whole tree); `isExpandable` is `isDirectory` — a directory with no
  // children still shows an expand/collapse button, mirroring the original
  // FileTree's unconditional folder toggle.
  function toTreeNode(n: PathTreeNode): TreeNode {
    return {
      id: n.path,
      name: n.name,
      isExpandable: n.isDirectory,
      children: n.children.map(toTreeNode),
    };
  }

  let nodes = $derived(buildPathTree(entries).map(toTreeNode));
</script>

{#snippet fileLeading(entry: TreeNode, collapsed: boolean)}
  {#if entry.isExpandable}
    <Icon
      icon={collapsed ? folderIcon : folderOpenIcon}
      class="w-3.5 h-3.5 shrink-0 text-warning-ink/80"
    />
  {:else}
    <Icon
      icon={fileCodeIcon}
      class="w-3.5 h-3.5 shrink-0 text-base-content/50"
    />
  {/if}
{/snippet}

{#snippet fileRowTail(entry: TreeNode)}
  {#if oncreatefile || oncreatedirectory || onrename || ondelete}
    {#if entry.isExpandable}
      {#if oncreatefile}
        <button
          class="text-xs text-base-content/60 hover:text-base-content"
          title="New file"
          aria-label="New file"
          onclick={() => oncreatefile(entry.id)}
        >
          <Icon icon={newFileIcon} class="h-3.5 w-3.5" />
        </button>
      {/if}
      {#if oncreatedirectory}
        <button
          class="text-xs text-base-content/60 hover:text-base-content"
          title="New folder"
          aria-label="New folder"
          onclick={() => oncreatedirectory(entry.id)}
        >
          <Icon icon={newFolderIcon} class="h-3.5 w-3.5" />
        </button>
      {/if}
    {/if}
    {#if onrename}
      <button
        class="text-xs text-base-content/60 hover:text-base-content"
        title="Rename"
        aria-label="Rename"
        onclick={() => onrename(entry.id)}
      >
        <Icon icon={renameIcon} class="h-3.5 w-3.5" />
      </button>
    {/if}
    {#if ondelete}
      <button
        class="text-xs text-base-content/60 hover:text-error-ink"
        title="Delete"
        aria-label="Delete"
        onclick={() => ondelete(entry.id)}
      >
        <Icon icon={deleteIcon} class="h-3.5 w-3.5" />
      </button>
    {/if}
  {/if}
{/snippet}

<div class="flex flex-col gap-2">
  {#if oncreatefile || oncreatedirectory}
    <div class="flex gap-2">
      {#if oncreatefile}
        <button class="btn btn-ghost btn-xs" onclick={() => oncreatefile("")}>
          + File
        </button>
      {/if}
      {#if oncreatedirectory}
        <button
          class="btn btn-ghost btn-xs"
          onclick={() => oncreatedirectory("")}
        >
          + Folder
        </button>
      {/if}
    </div>
  {/if}

  <Tree
    {nodes}
    bind:selectedId={selectedPath}
    emptyMessage="No files yet."
    leading={fileLeading}
    rowTail={fileRowTail}
  />
</div>

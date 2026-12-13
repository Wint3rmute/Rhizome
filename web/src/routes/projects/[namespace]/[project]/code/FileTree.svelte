<script lang="ts">
  import Icon from "../../../../../components/Icon.svelte";
  import IconButton from "../../../../../components/IconButton.svelte";
  // The editor's file-tree sidebar — now a thin adapter over the reusable
  // `Tree` shell. Talks to the page only through paths (a Dirent[] listing in,
  // a selected path bound out, and callback props for the CRUD actions) — it
  // never imports ProjectFs/ProjectStore itself, so the actual fs.* calls (and
  // their error handling) stay owned by +page.svelte, matching how the rest of
  // this app keeps I/O out of presentation components.
  import type { Dirent } from "../../../../../vfs/fs";
  import {
    buildPathTree,
    type PathTreeNode,
  } from "../../../../../vfs/pathTree";
  import Tree from "../../../../../components/Tree.svelte";
  import type { TreeNode } from "../../../../../components/treeTypes";
  import {
    builtin,
    fileCodeIcon,
    folderIcon,
    folderOpenIcon,
  } from "../../../../../iconHelper";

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
        <IconButton
          icon={newFileIcon}
          label="New file"
          reveal="row"
          onclick={() => oncreatefile(entry.id)}
        />
      {/if}
      {#if oncreatedirectory}
        <IconButton
          icon={newFolderIcon}
          label="New folder"
          reveal="row"
          onclick={() => oncreatedirectory(entry.id)}
        />
      {/if}
    {/if}
    {#if onrename}
      <IconButton
        icon={renameIcon}
        label="Rename"
        reveal="row"
        onclick={() => onrename(entry.id)}
      />
    {/if}
    {#if ondelete}
      <IconButton
        icon={deleteIcon}
        label="Delete"
        tone="danger"
        reveal="row"
        onclick={() => ondelete(entry.id)}
      />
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

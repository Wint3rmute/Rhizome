<!-- Rows of projects, as the projects list and a namespace page show them:
     the card opens the project; in database mode the owner's namespace
     links to its page and badges say who may see it and whether you may
     only view it. Edit, Rename and Delete show only where you may manage
     the project (always outside database mode, where everyone owns
     everything). -->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { projectParams } from "../vfs/projectId";
  import { canManage, type Project } from "../vfs/types";
  import { openProject } from "./projectActions";

  interface Props {
    projects: Project[];
    onRename: (project: Project) => void;
    onDelete: (project: Project) => void;
    /** Whether each row names its owner's namespace (off on a namespace page). */
    showNamespace?: boolean;
  }

  let { projects, onRename, onDelete, showNamespace = true }: Props = $props();
</script>

<ul class="space-y-2">
  {#each projects as project (project.id)}
    {@const params = projectParams(project.id)}
    {@const shared = project.visibility !== undefined}
    <li class="card relative flex-row items-center px-4 py-3 gap-4">
      {#snippet badges()}
        {#if project.visibility === "private"}
          <span class="badge badge-sm badge-ghost ml-1">Private</span>
        {:else if project.visibility === "internal"}
          <span class="badge badge-sm badge-ghost ml-1">Internal</span>
        {/if}
        {#if project.role === "viewer"}
          <span class="badge badge-sm badge-outline ml-1">View only</span>
        {/if}
      {/snippet}
      <!-- Stretch the project button over the card. The namespace and
           management controls sit above it as separate click targets. -->
      {#if shared && showNamespace}
        <!-- "ada / Drone": the owner's namespace links to its page, the
             name opens the project. -->
        <div class="flex-1 min-w-0">
          <div class="flex flex-wrap items-baseline gap-x-1">
            <a
              class="z-10 link link-hover font-mono text-sm text-base-content/60"
              href={resolve("/projects/[namespace]", {
                namespace: params.namespace,
              })}
            >
              {params.namespace}
            </a>
            <span class="text-base-content/40">/</span>
            <button
              class="text-left cursor-pointer after:absolute after:inset-0 font-semibold text-base-content"
              onclick={() => openProject(project)}
            >
              {project.name}
            </button>
            {@render badges()}
          </div>
          <div class="text-xs text-base-content/50">
            Updated {new Date(project.updatedAt).toLocaleString()}
          </div>
        </div>
      {:else}
        <button
          class="flex-1 min-w-0 text-left cursor-pointer after:absolute after:inset-0"
          onclick={() => openProject(project)}
        >
          <div class="font-semibold text-base-content">
            {project.name}
            {@render badges()}
          </div>
          <div class="text-xs text-base-content/50">
            Updated {new Date(project.updatedAt).toLocaleString()}
          </div>
        </button>
      {/if}
      {#if canManage(project)}
        {#if shared}
          <a
            class="z-10 btn btn-ghost btn-sm"
            href={resolve("/projects/[namespace]/[project]/settings", params)}
          >
            Edit
          </a>
        {/if}
        <button
          class="z-10 btn btn-ghost btn-sm"
          onclick={() => onRename(project)}
        >
          Rename
        </button>
        <button
          class="z-10 btn btn-ghost btn-sm text-error-ink"
          onclick={() => onDelete(project)}
        >
          Delete
        </button>
      {/if}
    </li>
  {/each}
</ul>

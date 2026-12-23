<!-- Rows of projects, as the projects list and a namespace page show them:
     the card opens the project; in database mode the owner's namespace
     links to its page and badges say who may see it and whether you may
     only view it. -->
<script lang="ts">
  import { resolve } from "$app/paths";
  import { projectParams } from "../vfs/projectId";
  import type { Project } from "../vfs/types";
  import { openProject } from "./projectActions";

  interface Props {
    projects: Project[];
    /** Whether each row names its owner's namespace (off on a namespace page). */
    showNamespace?: boolean;
  }

  let { projects, showNamespace = true }: Props = $props();
</script>

<ul class="space-y-2">
  {#each projects as project (project.id)}
    {const params = $derived(projectParams(project.id))}
    {const shared = $derived(project.visibility !== undefined)}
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
      <!-- Stretch the project button over the card. The namespace link
           sits above it as a separate click target. -->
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
    </li>
  {/each}
</ul>

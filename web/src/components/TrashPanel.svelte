<script lang="ts">
  import type { TrashedProject } from "../vfs/trash";

  // The trash under the projects list (database mode): deleted projects wait
  // here, keeping their address, until they are restored or deleted for good.
  // Presentational only: ProjectsPage owns the list and the requests.
  interface Props {
    projects: TrashedProject[];
    onRestore: (project: TrashedProject) => void;
    onDeleteForGood: (project: TrashedProject) => void;
  }

  let { projects, onRestore, onDeleteForGood }: Props = $props();
</script>

<details class="collapse collapse-arrow bg-base-200 mt-6" data-testid="trash">
  <summary class="collapse-title font-semibold">
    Trash ({projects.length})
  </summary>
  <div class="collapse-content">
    <p class="text-sm text-base-content/60 mb-3">
      Deleted projects keep their address until you restore them or delete them
      for good.
    </p>
    <ul class="space-y-2">
      {#each projects as project (project.id)}
        <li class="card bg-base-100 flex-row items-center px-4 py-3 gap-4">
          <div class="flex-1">
            <div class="font-semibold text-base-content">{project.name}</div>
            <div class="text-xs text-base-content/50">
              Deleted {new Date(project.deletedAt).toLocaleString()}
            </div>
          </div>
          <button
            class="btn btn-ghost btn-sm"
            onclick={() => onRestore(project)}
          >
            Restore
          </button>
          <button
            class="btn btn-ghost btn-sm text-error-ink"
            onclick={() => onDeleteForGood(project)}
          >
            Delete for good
          </button>
        </li>
      {/each}
    </ul>
  </div>
</details>

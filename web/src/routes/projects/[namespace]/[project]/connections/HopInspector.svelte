<script lang="ts">
  import ConnectionInspector from "../modeling/ConnectionInspector.svelte";
  import DeleteConnectionModal from "../modeling/DeleteConnectionModal.svelte";
  import {
    buildDeleteConnectionRequest,
    type DeleteConnectionRequest,
  } from "../modeling/deleteConnection";
  import { flowStepLines, flowStepsUsing } from "../flows/flowRefs";
  import { connectionInspection } from "../modeling/connectionInspection";
  import { projectLock } from "../../../../../collab/projectLock.svelte";
  import { toastState } from "../../../../../ToastState.svelte";
  import type { ModelMutationOp } from "../../../../../history/applyMutation";
  import type { ProjectModel } from "../../../../../ProjectModel.svelte";
  import type { RawModelPayload } from "../../../../../modelView";
  import type { Breakdown, Occurrence } from "./breakdown";
  import HopDetails from "./HopDetails.svelte";
  import { editConnection, type ConnectionRename } from "./connectionEdits";
  let {
    graph,
    projectId,
    selected,
    project,
    select,
    onpreview,
    onopen,
    renamed,
  }: {
    graph: Breakdown;
    projectId: string;
    selected: Occurrence;
    project: ProjectModel | undefined;
    select: (node: Occurrence) => void;
    onpreview: (node: Occurrence | undefined) => void;
    onopen: () => void;
    renamed: (rename: ConnectionRename) => void;
  } = $props();
  const entry = $derived(selected.entry);
  const ref = $derived(entry.ref);
  const raw = $derived(
    project?.raw ?? (graph.model.to_js() as RawModelPayload),
  );
  const inspected = $derived(
    connectionInspection(
      graph.model,
      raw,
      graph.components,
      graph.index,
      entry,
    ),
  );
  const route = $derived({ steps: graph.steps(selected), keys: graph.keys });
  const readonly = $derived(!project || projectLock.readonly);
  let request = $state.raw<DeleteConnectionRequest | null>(null);
  let panel: HTMLDivElement;
  const selectedId = $derived(selected.id);
  $effect(() => {
    void selectedId;
    panel.scrollTop = 0;
    onpreview(undefined);
  });
  function edit(op: ModelMutationOp) {
    if (!project || readonly) return;
    return editConnection(projectId, project, op, renamed);
  }
  async function askDelete() {
    const { label, scopePath } = ref;
    const conn = graph.model.connections()[entry.id];
    if (!conn || readonly || !project?.fs) return;
    const target = buildDeleteConnectionRequest(graph.model, label, {
      scopePath,
      from: conn.from,
      to: conn.to,
    });
    if (!target) return;
    try {
      const steps = await flowStepsUsing(project.fs, [
        { kind: "connection", name: scopePath + "/" + label },
      ]);
      request = { ...target, flowSteps: flowStepLines(steps) };
    } catch (error) {
      toastState.show(String(error), "error");
    }
  }
  async function confirmDelete(ports: string[]) {
    if (!request?.scopePath) return;
    const { label, scopePath } = request;
    if (
      await edit({
        kind: "delete_connection_by_label",
        label,
        scopePath,
        ...(ports.length ? { removePorts: true, ports } : {}),
      })
    )
      request = null;
  }
</script>

<div bind:this={panel} class="min-h-0 flex-1 overflow-y-auto p-4">
  <ConnectionInspector
    {...inspected}
    {projectId}
    {readonly}
    connections={graph.index}
    shownLabels={[]}
    {route}
    inspectHop={select}
    previewHop={onpreview}
    onupdate={(patch) =>
      void edit({ kind: "update_connection", ...ref, patch })}
    onreverse={() => void edit({ kind: "reverse_connection", ...ref })}
    onrename={(newLabel) =>
      void edit({ kind: "rename_connection", ...ref, newLabel })}
    onupdateport={(end, label, patch) => {
      const component = graph.components.get(entry[end]);
      if (component)
        void edit({
          kind: "update_component",
          path: component.source ?? entry[end],
          patch: {
            ports: component.ports.map((port) =>
              port.label === label ? { ...port, ...patch } : port,
            ),
          },
        });
    }}
    onrenameport={(end, label, newLabel) =>
      void edit({
        kind: "rename_port",
        component: entry[end],
        label,
        newLabel,
      })}
    ondelete={() => void askDelete()}
  >
    {#snippet context()}
      <HopDetails {graph} {projectId} {selected} {select} {onopen} />
    {/snippet}
  </ConnectionInspector>
</div>
<DeleteConnectionModal
  {request}
  onconfirm={(ports) => void confirmDelete(ports)}
  onclose={() => (request = null)}
/>

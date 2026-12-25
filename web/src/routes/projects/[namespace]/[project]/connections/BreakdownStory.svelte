<script lang="ts">
  import {
    get_example_projects,
    compile_system,
  } from "../../../../../rhizome_wasm_wrapper";
  import Breakdown from "./Breakdown.svelte";
  import ConnectionWorkspace from "./ConnectionWorkspace.svelte";
  import { breakdown, connectionIndex } from "./breakdown";

  let { incomplete = false }: { incomplete?: boolean } = $props();
  // Compile the bundled example after preview loads WASM. Keep the graph,
  // including back references, out of Storybook's serializable args.
  function example(incomplete: boolean) {
    const main = get_example_projects()
      .find((p) => p.id === "homelab")
      ?.files.find((f) => f.path === "main.hcl");
    if (!main) throw new Error("Missing homelab example");
    const source = incomplete
      ? main.content.replace(/realized_by\s*= \["thinkcentre-wan"\]/, "")
      : main.content;
    const result = compile_system([{ filename: "main.hcl", content: source }]);
    const model = result.model();
    if (!model) throw new Error("Cannot compile homelab");
    const index = connectionIndex(model);
    const root = index.find((c) => c.ref.label === "photos");
    if (!root) throw new Error("Missing photos connection");

    return {
      index,
      root,
      source,
      graph: breakdown(model, index, root, result.diagnostics()),
    };
  }
  const exampleProject = $derived(example(incomplete));
</script>

<ConnectionWorkspace
  projectId="local/homelab"
  index={exampleProject.index}
  selected={exampleProject.root}
>
  <Breakdown
    projectId="local/homelab"
    graph={exampleProject.graph}
    source={exampleProject.source}
  />
</ConnectionWorkspace>

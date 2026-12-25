<script lang="ts">
  import nestedRoute from "../../../../../../e2e/nested-route.hcl?raw";
  import {
    get_example_projects,
    compile_system,
  } from "../../../../../rhizome_wasm_wrapper";
  import Breakdown from "./Breakdown.svelte";
  import ConnectionWorkspace from "./ConnectionWorkspace.svelte";
  import { breakdown, connectionIndex } from "./breakdown";

  let {
    model = "homelab",
    connection = "photos",
    edits = [],
  }: {
    model?: "homelab" | "nested-route";
    connection?: string;
    /** Text replaced in the model's source, to break its route. */
    edits?: [from: string, to: string][];
  } = $props();
  const projectId = $derived(`local/${model}`);

  function sourceOf(name: typeof model) {
    if (name === "nested-route") return nestedRoute;
    const main = get_example_projects()
      .find((p) => p.id === name)
      ?.files.find((f) => f.path === "main.hcl");
    if (!main) throw new Error(`Missing ${name} example`);
    return main.content;
  }
  // Compile after preview loads WASM. Keep the graph, including back
  // references, out of Storybook's serializable args.
  function example() {
    const source = edits.reduce((text, [from, to]) => {
      if (!text.includes(from)) throw new Error(`Nothing to edit: ${from}`);
      return text.replace(from, to);
    }, sourceOf(model));
    const result = compile_system([{ filename: "main.hcl", content: source }]);
    const compiled = result.model();
    if (!compiled) throw new Error(`Cannot compile ${model}`);
    const index = connectionIndex(compiled);
    const root = index.find((c) => c.ref.label === connection);
    if (!root) throw new Error(`Missing ${connection} connection`);

    return {
      index,
      root,
      source,
      graph: breakdown(compiled, index, root, result.diagnostics()),
    };
  }
  const exampleProject = $derived(example());
</script>

<ConnectionWorkspace
  {projectId}
  index={exampleProject.index}
  selected={exampleProject.root}
>
  <Breakdown
    {projectId}
    graph={exampleProject.graph}
    source={exampleProject.source}
  />
</ConnectionWorkspace>

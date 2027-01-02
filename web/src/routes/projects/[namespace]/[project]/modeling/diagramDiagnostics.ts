import type { ComponentJS, ConnectionJS, DiagnosticJS, PortJS } from "rhizome";

type Finding = Pick<DiagnosticJS, "target" | "code" | "message">;

function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

// Index the actual endpoints, even when the diagram projects a connection
// onto a visible ancestor. Neither a source line nor a label identifies a copy.
export function diagramDiagnostics(
  diagnostics: readonly Finding[],
  components: readonly Pick<ComponentJS, "label" | "source">[],
  ports: readonly Pick<PortJS, "label" | "owner_component_index">[],
  connections: readonly Pick<
    ConnectionJS,
    "from" | "to" | "from_port" | "to_port"
  >[],
) {
  const nodes = new Map<number, Finding[]>();
  const edges = new Map<number, Finding[]>();
  const placements = new Map<string, number[]>();
  components.forEach(({ source }, index) => {
    if (source !== undefined) append(placements, source, index);
  });
  const byPort = new Map<string, number[]>();
  const key = (owner: number, label: string) => `${String(owner)}/${label}`;
  connections.forEach(({ from, to, from_port, to_port }, index) => {
    if (from_port !== undefined) append(byPort, key(from, from_port), index);
    if (to_port !== undefined && (to !== from || to_port !== from_port))
      append(byPort, key(to, to_port), index);
  });
  for (const row of diagnostics) {
    const { target } = row;
    if (!target) continue;
    if ("component" in target) {
      const component = components[target.component];
      if (!component) continue;
      append(nodes, target.component, row);
      // A definition's findings apply to every placement. An instance's
      // findings (e.g. W003) belong only to that instance.
      if (component.source === undefined) {
        for (const id of placements.get(component.label) ?? [])
          append(nodes, id, row);
      }
    } else if ("port" in target) {
      const port = ports[target.port];
      if (!port) continue;
      const owner = port.owner_component_index;
      append(nodes, owner, row);
      // A proxy can be unused outside while wired inside. W010 belongs
      // to the component, never to its working delegation connection.
      if (row.code === "W010") continue;
      for (const id of byPort.get(key(owner, port.label)) ?? [])
        append(edges, id, row);
    } else {
      append(edges, target.connection, row);
      // A protocol mismatch concerns the two ports together.
      const wire = connections[target.connection];
      if (row.code === "W008" && wire) {
        append(nodes, wire.from, row);
        if (wire.from !== wire.to) append(nodes, wire.to, row);
      }
    }
  }
  return { nodes, edges };
}

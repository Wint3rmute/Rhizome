// Projects the compiled model into the plain shapes `interfaces.ts` works on.
// Kept apart from that module so the derivation stays free of the wasm types.
import type { ModelJS } from "rhizome";
import {
  componentDataByKey,
  type RawModelPayload,
} from "../../../../modelView";
import { componentKeyAt } from "../../../../modelKeys";
import type {
  IfaceComponent,
  IfaceConnection,
  IfaceProtocol,
  SourceSpot,
} from "./interfaces";

export interface InterfacesInput {
  components: IfaceComponent[];
  connections: IfaceConnection[];
  protocols: Map<string, IfaceProtocol>;
}

type RawComponent = NonNullable<RawModelPayload["components"]>[number];

/** True when the component belongs to a reusable definition's own tree
 * rather than to a system. */
function inDefinitionTree(
  components: readonly RawComponent[],
  index: number,
): boolean {
  let parent = components[index]?.parent;
  while (parent?.Component !== undefined) {
    parent = components[parent.Component]?.parent;
  }
  return parent?.System === undefined;
}

/** The source spot a wasm port or connection reports, if it has one. */
function spot(
  declaration:
    { file?: string | undefined; line?: number | undefined } | undefined,
): SourceSpot | undefined {
  const file = declaration?.file;
  const line = declaration?.line;
  return file === undefined || line === undefined ? undefined : { file, line };
}

export function interfacesInput(model: ModelJS | undefined): InterfacesInput {
  if (model === undefined) {
    return { components: [], connections: [], protocols: new Map() };
  }
  const raw = model.to_js() as RawModelPayload;
  const rawComponents = raw.components ?? [];
  const keys = model.component_keys();
  const data = componentDataByKey(model);
  const portJs = model.ports();
  const definitions = new Set(raw.definitions ?? []);

  const components: IfaceComponent[] = [];
  rawComponents.forEach((component, index) => {
    const isDefinition = inDefinitionTree(rawComponents, index);
    // A definition's nested children repeat on every instance; only its root
    // is a scope of its own.
    if (isDefinition && !definitions.has(index)) return;
    const key = componentKeyAt(keys, index);
    const ports = data.get(key)?.ports ?? [];
    components.push({
      key,
      label: component.label,
      fullName: component.full_name ?? "",
      icon: data.get(key)?.icon ?? "",
      color: data.get(key)?.color ?? "default",
      isDefinition,
      ports: ports.map((p, i) => ({
        label: p.label,
        fullName: p.full_name ?? "",
        protocol: p.protocol ?? "",
        role: p.role,
        external: p.external === true,
        required: p.required ?? true,
        tags: p.tags ?? [],
        inferredFrom: p.inferred === true ? p.inferredFrom : undefined,
        location: spot(portJs[component.ports?.[i] ?? -1]),
      })),
    });
  });

  const connections = model.connections().map((conn): IfaceConnection => ({
    label: conn.label,
    fromKey: componentKeyAt(keys, conn.from),
    fromPort: conn.from_port ?? undefined,
    toKey: componentKeyAt(keys, conn.to),
    toPort: conn.to_port ?? undefined,
    isDelegation: conn.is_delegation,
    realizedBy: conn.realized_by.map((ref) => ref.label),
    location: spot(conn),
  }));

  const messages = raw.messages ?? [];
  const fields = raw.fields ?? [];
  const protocols = new Map<string, IfaceProtocol>();
  for (const protocol of raw.protocols ?? []) {
    protocols.set(protocol.label, {
      label: protocol.label,
      fullName: protocol.full_name ?? "",
      messages: (protocol.messages ?? []).flatMap((mi) => {
        const message = messages[mi];
        if (message === undefined) return [];
        return [
          {
            label: message.label,
            fullName: message.full_name ?? "",
            fields: (message.fields ?? []).flatMap((fi) => {
              const field = fields[fi];
              return field === undefined
                ? []
                : [
                    {
                      label: field.label,
                      type: field.field_type ?? "",
                      unit: field.unit ?? "",
                    },
                  ];
            }),
          },
        ];
      }),
    });
  }

  return { components, connections, protocols };
}

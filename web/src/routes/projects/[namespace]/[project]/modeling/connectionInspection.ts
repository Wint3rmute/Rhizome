import type { Model } from "rhizome";
import type { ModelJS } from "rhizome";
import {
  type ComponentData,
  type ConnectionData,
  protocolDataList,
  protocolUnresolvedReason,
  protocolUsageCount,
  realizationCandidates,
} from "../../../../../modelView";

// Use a scoped model reference even when no diagram draws this connection.
export function connectionInspection(
  model: ModelJS | undefined,
  raw: Model | undefined,
  componentData: ReadonlyMap<string, ComponentData>,
  allConnectionData: readonly ConnectionData[],
  connection: ConnectionData,
) {
  const fromKey = connection.from;
  const toKey = connection.to;
  const endpointPort = (key: string, portLabel: string | undefined) =>
    portLabel === undefined
      ? undefined
      : componentData.get(key)?.ports.find((port) => port.label === portLabel);
  const fromPort = endpointPort(fromKey, connection.from_port);
  const toPort = endpointPort(toKey, connection.to_port);
  const fromComponent = componentData.get(fromKey);
  const toComponent = componentData.get(toKey);

  const protocols = protocolDataList(model);
  const protocol =
    connection.protocol === undefined
      ? undefined
      : protocols.find((p) => p.label === connection.protocol);
  const protocolReason =
    connection.protocol === undefined
      ? protocolUnresolvedReason(
          fromPort ? { protocol: fromPort.protocol ?? "" } : undefined,
          toPort ? { protocol: toPort.protocol ?? "" } : undefined,
          protocols.map((p) => p.label),
        )
      : undefined;

  // Other users of the protocol: this connection is one of them, and its
  // own two endpoint ports are two of the ports.
  const protocolUsage =
    protocol === undefined
      ? undefined
      : {
          connections:
            protocolUsageCount(allConnectionData, protocol.label) - 1,
          ports:
            [...componentData.values()].reduce(
              (count, data) =>
                count +
                data.ports.filter((port) => port.protocol === protocol.label)
                  .length,
              0,
            ) - 2,
        };

  // A connection in a reusable component (anything that is not a system's
  // own scope) is shared with every copy of it in the instances.
  const systemLabels = new Set(
    (raw?.systems ?? []).map((system) => system.label),
  );

  return {
    connection,
    candidates: realizationCandidates(model, allConnectionData, connection.ref),
    fromLabel: fromComponent?.label ?? fromKey,
    toLabel: toComponent?.label ?? toKey,
    fromIcon: fromComponent?.icon ?? undefined,
    toIcon: toComponent?.icon ?? undefined,
    fromKey,
    toKey,
    fromPorts: fromComponent?.ports ?? [],
    toPorts: toComponent?.ports ?? [],
    sharedWithCopies: !systemLabels.has(connection.ref.scopePath),
    protocol,
    protocolReason,
    protocolUsage,
  };
}

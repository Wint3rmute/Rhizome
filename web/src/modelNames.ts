// The one rule every model name follows (systems, definitions, instances,
// ports, connections, protocols), shared by every name field. It mirrors the
// core rename engine's refusals (`E000`), so a field says it before the model
// does. Kept free of WASM imports so stories load it as is.

/**
 * Why `name` cannot name a `kind` (the noun messages use: "port",
 * "connection", …), or `undefined` when it can. `taken` holds the labels
 * already used in the name's namespace, without the entity's own: ports per
 * definition, instances per container, and every other kind model-wide
 * (views key connections by name).
 */
export function nameProblem(
  kind: string,
  name: string,
  taken: readonly string[],
): string | undefined {
  const trimmed = name.trim();
  if (trimmed === "") return `Give the ${kind} a name.`;
  if (trimmed.includes("/")) return `A ${kind} name cannot contain “/”.`;
  if (taken.includes(trimmed)) {
    return `A ${kind} named “${trimmed}” already exists.`;
  }
  return undefined;
}

// Validation for a definition's new name, shared by the Inventory detail
// header. Kept free of WASM imports so the stories load it as is.

/** Why `name` cannot name a definition, or `undefined` when it can. `taken`
 * holds every other definition label in the model: definitions are global,
 * so a name is taken anywhere. Mirrors the core `rename_component`
 * refusals, so the header says it before the model does. */
export function definitionNameProblem(
  name: string,
  taken: readonly string[],
): string | undefined {
  const trimmed = name.trim();
  if (trimmed === "") return "Give the definition a name.";
  if (trimmed.includes("/")) return "A definition name cannot contain “/”.";
  if (taken.includes(trimmed)) {
    return `A definition named “${trimmed}” already exists.`;
  }
  return undefined;
}

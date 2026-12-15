// What a save changed in model terms (proposal 0007, task 0007.10).
//
// The server compares the model of every revision with the one before
// (`rhizome_core::diff_models`) and stores the result with the revision:
// `GET …/revisions` carries it as `modelDiff`, and the activity feed sums it
// per editing session (`changes`, `highlights`). Pure helpers: the wording is
// unit tested and the components only lay it out.
import { z } from "zod";

const EntityKindSchema = z.enum([
  "system",
  "component",
  "port",
  "connection",
  "protocol",
]);

/** What happened to an entity. */
const ChangeKindSchema = z.enum(["added", "removed", "changed", "renamed"]);

export const ModelChangeSchema = z.object({
  entity: EntityKindSchema,
  path: z.string(),
  change: ChangeKindSchema,
  from: z.string().optional(),
  fields: z.array(z.string()).optional(),
});

/** One entity that was added, removed, changed or renamed. */
export type ModelChange = z.infer<typeof ModelChangeSchema>;

export const ModelDiffSchema = z.object({
  /** False when either model did not resolve: nothing could be compared. */
  comparable: z.boolean(),
  changes: z.array(ModelChangeSchema),
});

/** What a revision changed, in model terms. */
export type ModelDiff = z.infer<typeof ModelDiffSchema>;

export const ChangeCountsSchema = z.object({
  added: z.number(),
  removed: z.number(),
  changed: z.number(),
  renamed: z.number(),
});

/** How many entities were added, removed, changed and renamed. */
export type ChangeCounts = z.infer<typeof ChangeCountsSchema>;

/** No changes at all. */
export const NO_CHANGES: ChangeCounts = {
  added: 0,
  removed: 0,
  changed: 0,
  renamed: 0,
};

/** The counts of `diff`. */
export function countChanges(diff: ModelDiff): ChangeCounts {
  const counts = { ...NO_CHANGES };
  for (const change of diff.changes) counts[change.change] += 1;
  return counts;
}

/** All the changes together. */
export function totalChanges(counts: ChangeCounts): number {
  return counts.added + counts.removed + counts.changed + counts.renamed;
}

/** "added component drone/esc", "renamed port a/x to a/y", … */
export function describeChange(change: ModelChange): string {
  const what = `${change.entity} ${change.path}`;
  const fields = (change.fields ?? []).map((f) => f.replaceAll("_", " "));
  switch (change.change) {
    case "added":
      return `added ${what}`;
    case "removed":
      return `removed ${what}`;
    case "changed":
      return `changed ${what}: ${fields.join(", ")}`;
    case "renamed":
      return `renamed ${change.entity} ${change.from ?? ""} to ${change.path}${
        fields.length > 0 ? ` (also ${fields.join(", ")})` : ""
      }`;
  }
}

/** "1 change", "14 changes". */
export function changeCount(total: number): string {
  return total === 1 ? "1 change" : `${String(total)} changes`;
}

/**
 * The counts in a few words: "3 added, 1 renamed". Kinds with none are left
 * out; "" when nothing changed.
 */
export function describeCounts(counts: ChangeCounts): string {
  return (["added", "removed", "changed", "renamed"] as const)
    .filter((kind) => counts[kind] > 0)
    .map((kind) => `${String(counts[kind])} ${kind}`)
    .join(", ");
}

/**
 * What a revision's diff says, in a few words: "3 added, 1 renamed", "No
 * model changes", or why it says nothing.
 */
export function summarizeDiff(diff: ModelDiff): string {
  if (!diff.comparable) return "Model could not be compared";
  const counts = describeCounts(countChanges(diff));
  return counts === "" ? "No model changes" : counts;
}

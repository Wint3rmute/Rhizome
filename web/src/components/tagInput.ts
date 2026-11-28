/**
 * Adds the tags typed into a chip input. Commas and whitespace separate tags
 * (a tag never contains either: space and comma are what confirm a chip), so
 * a pasted "power, video" becomes two chips. Empty and duplicate tags are
 * skipped; when nothing is added the result equals the input list, so callers
 * can skip a no-op write by comparing lengths.
 */
export function addTags(tags: readonly string[], raw: string): string[] {
  const next = [...tags];
  for (const tag of raw.split(/[\s,]+/)) {
    if (tag !== "" && !next.includes(tag)) next.push(tag);
  }
  return next;
}

/** Removes one tag chip. */
export function removeTag(tags: readonly string[], tag: string): string[] {
  return tags.filter((t) => t !== tag);
}

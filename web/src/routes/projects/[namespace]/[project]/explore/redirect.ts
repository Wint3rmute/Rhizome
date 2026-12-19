// Explore was removed with proposal 0008: Modeling's read-only mode shows
// diagrams and Flows take its navbar slot. Old links keep working by landing
// on the same view in Modeling, with the pinned revision or baseline and the
// linked thread carried over.

/** The Modeling URL (path + query) an old Explore URL now leads to. */
export function exploreRedirect(modelingBase: string, url: URL): string {
  const view = url.searchParams.get("diagram") ?? "";
  const kept = new URLSearchParams();
  for (const key of ["revision", "baseline", "thread"]) {
    const value = url.searchParams.get(key);
    if (value !== null) kept.set(key, value);
  }
  const path = `${modelingBase.replace(/\/$/, "")}/${view}`.replace(/\/$/, "");
  const query = kept.toString();
  return query === "" ? path : `${path}?${query}`;
}

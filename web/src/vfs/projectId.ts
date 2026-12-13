// A project's id is its address: `<namespace>/<slug>`, the same string the
// server uses (`/api/projects/<namespace>/<slug>`) and the URL shows
// (`/projects/<namespace>/<slug>/…`). The slug is derived from the project's
// name (see ./slug); the namespace says whose project it is. Browser-only and
// folder modes have no owners, so every project there lives in `local`.
//
// Deliberately DOM/storage free, like ./slug.

/** The namespace of every project in browser-only and folder modes. */
export const LOCAL_NAMESPACE = "local";

/** The route params that name one project. */
export interface ProjectParams {
  namespace: string;
  project: string;
}

/** The id of the project at `slug` in the local namespace: `local/<slug>`. */
export function localProjectId(slug: string): string {
  return `${LOCAL_NAMESPACE}/${slug}`;
}

/** Whether `id` is a namespaced project id: two non-empty parts. */
export function isProjectId(id: string): boolean {
  const parts = id.split("/");
  return parts.length === 2 && parts.every((part) => part !== "");
}

/**
 * The route params of project `id`, for `resolve("/projects/[namespace]/
 * [project]/…")`. An id without a namespace (from before namespaces) is read
 * as a local one.
 */
export function projectParams(id: string): ProjectParams {
  const slash = id.indexOf("/");
  if (slash === -1) return { namespace: LOCAL_NAMESPACE, project: id };
  return { namespace: id.slice(0, slash), project: id.slice(slash + 1) };
}

/** The id of the project the route params name. */
export function projectIdFromParams(params: ProjectParams): string {
  return `${params.namespace}/${params.project}`;
}

/** The slug part of project `id`: `drone` for `local/drone`. */
export function projectSlugOf(id: string): string {
  return projectParams(id).project;
}

/**
 * The page segment of a project URL: `modeling` for
 * `/projects/local/drone/modeling/main.hcl`, or null for a path that is not
 * inside a project (or is the bare project address).
 */
export function projectSubpage(pathname: string): string | null {
  const segment = /^\/projects\/[^/]+\/[^/]+\/([^/]+)/.exec(pathname)?.[1];
  return segment ?? null;
}

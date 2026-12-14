// The project list's sections in database mode (proposal 0007): your own
// projects first, then the ones your groups own, then everything else you
// can see (public projects, internal ones, and ones shared with you).
//
// Pure and DOM free so it can be tested without rendering.
import { projectParams } from "../vfs/projectId";
import type { Project } from "../vfs/types";

/** One titled run of the project list. */
export interface ProjectSection {
  /** The heading, or null for the single list shown without an account. */
  title: string | null;
  projects: Project[];
}

/**
 * Splits `projects` (kept in their order) by owner: `me` is the account's
 * handle (null without one), `groups` the handles of the account's groups.
 * Empty sections are left out; without an account everything stays in one
 * untitled list, as in browser-only and folder modes.
 */
export function projectSections(
  projects: Project[],
  me: string | null,
  groups: readonly string[],
): ProjectSection[] {
  if (me === null && groups.length === 0) {
    return [{ title: null, projects }];
  }
  const mine: Project[] = [];
  const ours: Project[] = [];
  const others: Project[] = [];
  for (const project of projects) {
    const { namespace } = projectParams(project.id);
    if (namespace === me) mine.push(project);
    else if (groups.includes(namespace)) ours.push(project);
    else others.push(project);
  }
  const sections: ProjectSection[] = [
    { title: "Your projects", projects: mine },
    { title: "Your groups' projects", projects: ours },
    { title: "Other projects you can see", projects: others },
  ];
  return sections.filter((section) => section.projects.length > 0);
}

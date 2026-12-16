import { projectParams } from "../vfs/projectId";
import { resolve } from "$app/paths";
import type { ResolvedPathname } from "$app/types";
import { resolveIcon, type ResolvedIcon } from "../iconHelper";
import { TOUR_TARGETS } from "../tour/tourTargets";

/**
 * The project-scoped workspace pages, in navbar order. One list, imported
 * by the navbar (which renders it) and by the command palette (which
 * offers to jump to it) — the same reason the navbar's own desktop row and
 * mobile menu share a list: two copies of "where can I go" is two chances
 * to forget a page.
 *
 * `href` is a thunk so `resolve` still sees a literal route id (typed
 * routes), which it cannot do if the resolved string is stored instead.
 */
export type WorkspacePageId =
  | "overview"
  | "modeling"
  | "inventory"
  | "interfaces"
  | "explore"
  | "code"
  | "settings";

export interface WorkspacePage {
  id: WorkspacePageId;
  label: string;
  paletteLabel?: string;
  /** Lucide icon, drawn in the palette row and the mobile menu. */
  icon: ResolvedIcon | null;
  /** The guided tour's anchor for this page, for the navbar's spotlight. */
  tour?: string;
  href: (projectId: string) => ResolvedPathname;
}

export const WORKSPACE_PAGES: readonly WorkspacePage[] = [
  {
    id: "overview",
    label: "Overview",
    icon: resolveIcon("layout-dashboard"),
    tour: TOUR_TARGETS.navOverview,
    href: (id: string) =>
      resolve("/projects/[namespace]/[project]/overview", projectParams(id)),
  },
  {
    id: "modeling",
    label: "Modeling",
    icon: resolveIcon("workflow"),
    tour: TOUR_TARGETS.navModeling,
    // Modeling and Inventory name the open view / entity in their path (a
    // rest param that also matches the empty string), so the links point at
    // the bare page and let each view canonicalise itself to its first view
    // / entity on arrival.
    href: (id: string) =>
      resolve("/projects/[namespace]/[project]/modeling/[...view]", {
        ...projectParams(id),
        view: "",
      }),
  },
  {
    id: "inventory",
    label: "Inventory",
    icon: resolveIcon("boxes"),
    tour: TOUR_TARGETS.navInventory,
    href: (id: string) =>
      resolve("/projects/[namespace]/[project]/inventory/[...label]", {
        ...projectParams(id),
        label: "",
      }),
  },
  {
    id: "interfaces",
    label: "Interfaces",
    icon: resolveIcon("cable"),
    tour: TOUR_TARGETS.navInterfaces,
    href: (id: string) =>
      resolve("/projects/[namespace]/[project]/interfaces", projectParams(id)),
  },
  {
    id: "explore",
    label: "Explore",
    icon: resolveIcon("compass"),
    tour: TOUR_TARGETS.navExplore,
    href: (id: string) =>
      resolve("/projects/[namespace]/[project]/explore", projectParams(id)),
  },
  {
    id: "code",
    label: "Code",
    icon: resolveIcon("file-code"),
    tour: TOUR_TARGETS.navCode,
    href: (id: string) =>
      resolve("/projects/[namespace]/[project]/code", projectParams(id)),
  },
  {
    id: "settings",
    label: "Settings",
    paletteLabel: "project settings",
    icon: resolveIcon("sliders-horizontal"),
    href: (id: string) =>
      resolve("/projects/[namespace]/[project]/settings", projectParams(id)),
  },
];

// Sharing settings are only available for database projects.
export function workspacePages(accounts: boolean): readonly WorkspacePage[] {
  return accounts
    ? WORKSPACE_PAGES
    : WORKSPACE_PAGES.filter((page) => page.id !== "settings");
}

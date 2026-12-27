// Typed anchor names for the guided tours.
//
// Tour spotlights resolve through `[data-tour="..."]` selectors (see
// `tourSelector`) instead of bare HTML ids: ids are global, collide when a
// component renders twice (main diagram + embedded view) and break silently
// on rename — a key of this object is compiler-checked at every use site.
//
// Anchor rule: spotlight small chrome (bars, headers, controls), never
// viewport-filling panels — no outside card placement fits those, so the
// card escapes the viewport and the step goes dead.
export const TOUR_TARGETS = {
  /** Top navigation bar (links + project controls). */
  navbar: "navbar",
  /** Entry point to project pages when their navbar links are collapsed. */
  navMenu: "nav-menu",
  /** Navbar link to the Overview page (tour preview stops). */
  navOverview: "nav-overview",
  /** Navbar link to the Modeling page (tour preview stops). */
  navModeling: "nav-modeling",
  /** Navbar link to the Inventory page (tour preview stops). */
  navInventory: "nav-inventory",
  /** Navbar link to the Interfaces page. */
  navInterfaces: "nav-interfaces",
  /** Navbar link to the Flows page. */
  navFlows: "nav-flows",
  /** Navbar link to the Code page (tour preview stops). */
  navCode: "nav-code",
  /** Overview view gallery: top of the page, mounted for every compiled model. */
  overview: "overview-gallery",
  /** Diagrams floating toolbar (layout, zoom, add) — small and always
      in view, unlike the viewport-filling canvas (no outside placement
      fits that, so the canvas itself is never a spotlight target). */
  diagramToolbar: "diagrams-toolbar",
  /** Modeling browser and inspector. */
  diagramSidebar: "diagrams-sidebar",
  diagramInspector: "diagrams-inspector",
  /** Inventory filter tabs (above the list). */
  inventory: "inventory-list",
  /** Editor pane header (shows the open file). */
  editor: "editor-pane",
} as const;

export type TourTargetKey = keyof typeof TOUR_TARGETS;

/** Builds the `[data-tour="..."]` selector Zag resolves the target with. */
export function tourSelector(key: TourTargetKey): string {
  return `[data-tour="${TOUR_TARGETS[key]}"]`;
}

export function tourTarget(key: TourTargetKey): HTMLElement | null {
  const target = document.querySelector<HTMLElement>(tourSelector(key));
  // The desktop links stay mounted when the project menu takes over.
  // Follow the rendered navbar instead of duplicating its breakpoint.
  if (target && !target.getClientRects().length) {
    const navbar = target.closest(tourSelector("navbar"));
    const menu = navbar?.querySelector<HTMLElement>(tourSelector("navMenu"));
    if (menu?.getClientRects().length) return menu;
  }
  return target;
}

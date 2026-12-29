const LIGHT = ["light"] as const;
const BOTH = ["dark", "light"] as const;
const ALL = [...BOTH, "netrunner"] as const;
type Theme = (typeof ALL)[number];

interface Capture {
  themes: readonly Theme[];
  target?: string;
  context?: string;
  padding?: number;
  hide?: string;
  fullPage?: boolean;
  /** Overrides the global `maxDiffPixels` (playwright.vrt.config.ts). Only for a story whose
   * identical frame Chrome rasterizes two ways; name the cause beside it. */
  maxDiffPixels?: number;
}

const dialog = ".modal-box";
const detail = '[data-testid="inventory-pane-right"]';
const preview = '[data-testid="inventory-diagram"]';
const breakdown = '[data-testid="connection-breakdown"]';
const toolbar = '[data-testid="diagram-toolbar"]';
// The scrolling photographic backdrop: blur/scale compositing renders with
// sub-perceptual machine-dependent variance (same commit renders ±20 levels
// differently across hosts), so pages that sit over it mask it out of the
// comparison. The artwork itself stays covered 1:1 by backgrounds-background-*
// (no blur, no scaling), which is deterministic everywhere.
const scrollingBackdrop = '[data-testid="scrolling-background"]';

// Keep the original layout viewport. These settings change the compared
// region, not the responsive layout the story and its play function use.
const pages: Readonly<Partial<Record<string, Capture | false>>> = {
  "pages-code--default": false,
  // The whole workspace: the list beside the diagram, its legend and details.
  "pages-connection-breakdown--hop-timeline": { themes: LIGHT },
  "pages-connection-breakdown--shared-uplinks": { themes: LIGHT },
  "pages-connection-breakdown--incomplete": { themes: BOTH },
  "pages-connection-breakdown--incomplete-on-phone": { themes: LIGHT },
  "pages-connection-breakdown--nested-routes": {
    themes: LIGHT,
    target: breakdown,
  },
  "pages-connection-breakdown--route-warnings": {
    themes: LIGHT,
    target: breakdown,
  },
  "pages-diagrams-detail-view-menu--offers-to-create": false,
  "pages-diagrams-compilation-error--duplicate-project-block": {
    themes: BOTH,
    target: '.empty-state:has(h3:text-is("Model failed to compile"))',
    padding: 24,
  },
  "pages-diagrams-grid-graduations--grid-graduations-enabled": {
    themes: ["light", "netrunner"],
    target: '[data-testid="diagram-canvas"]',
    // The floating toolbar paints over the SVG; selecting the SVG alone
    // would still compare its pixels. Hide it only for this comparison.
    hide: `${toolbar}, [data-testid="activity-hint"]`,
  },
  "pages-diagrams-modeling-panes--panes-open-by-default": { themes: LIGHT },
  "pages-flows--empty": { themes: LIGHT },
  "pages-flows--list-search": {
    themes: LIGHT,
    target: '[data-testid="flows-pane-left"]',
  },
  "pages-flows--playing": { themes: BOTH },
  // The documentation popup's shell is shared with comment threads.
  "pages-flows--documentation-popup": { themes: BOTH },
  "pages-flows--editing": { themes: BOTH },
  "pages-flows--editing-broken-reference": {
    themes: BOTH,
    target: '[data-testid="flows-pane-right"]',
  },
  "pages-flows--highlight-search": {
    themes: LIGHT,
    target: '[data-testid="flows-pane-right"]',
  },
  // The view list opens in the top layer, below the dialog's search box:
  // the whole page shows both.
  "pages-flows--change-view-dialog": { themes: LIGHT },
  "pages-flows--flow-menu": {
    themes: LIGHT,
    target: '[data-testid="flows-pane-left"]',
  },
  "pages-flows--new-flow-dialog": { themes: BOTH, target: dialog },
  "pages-interfaces--default": { themes: BOTH },
  "pages-interfaces--warning-detail": { themes: LIGHT },
  "pages-interfaces--no-protocol-specified": { themes: LIGHT },
  "pages-interfaces--chapter-with-nothing-to-list": { themes: LIGHT },
  "pages-inventory--add-protocol-opens-creation-modal": {
    themes: LIGHT,
    target: dialog,
  },
  "pages-inventory--add-system-opens-creation-modal": {
    themes: LIGHT,
    target: dialog,
  },
  "pages-inventory--delete-tab-blocked-for-used-component": {
    themes: BOTH,
    target: detail,
  },
  "pages-inventory--documentation-editor-open": {
    themes: BOTH,
    target: detail,
  },
  "pages-inventory--protocol-detail": {
    themes: BOTH,
    target: '[data-testid="protocol-detail-pane"]',
  },
  "pages-inventory--style-tab-edits-the-component": {
    themes: BOTH,
    target: detail,
  },
  "pages-inventory--missing-default-diagram": {
    themes: BOTH,
    target: '[data-testid="inventory-empty-diagram"] > .card',
    padding: 12,
  },
  "pages-inventory--system-diagram-preview": {
    themes: BOTH,
    target: preview,
    hide: toolbar,
  },
  "pages-inventory--desktop": { themes: LIGHT },
  "pages-inventory--empty-model": { themes: LIGHT },
  "pages-inventory--panes-hidden-shows-rails": { themes: LIGHT },
  "pages-landing--mobile-stacks": {
    themes: ALL,
    // Chrome rasterizes the faded background diagram's edge strokes one of
    // two ways at the viewport's left and right edges (a few dozen pixels,
    // nowhere near the content), with the same DOM and fonts. Tolerate that,
    // not a real change.
    maxDiffPixels: 100,
  },
  // Keeps the scrolling backdrop: VRT disables CSS animations, which parks the
  // strip at offset 0, and this is the desktop-width shot that guards its
  // layout (tiles must keep their natural width) behind the hero card.
  "pages-landing--no-projects": { themes: ALL },
  "pages-projects--empty-projects": {
    themes: BOTH,
    hide: scrollingBackdrop,
  },
  "pages-projects--with-projects": {
    themes: BOTH,
    fullPage: true,
    hide: scrollingBackdrop,
  },
  // Database mode: the list split into yours, your groups' and the rest.
  "pages-projects--shared-projects": {
    themes: BOTH,
    hide: scrollingBackdrop,
  },
  // Only the opened trash panel: the rest of the page is the list above.
  "pages-projects--with-trash": {
    themes: BOTH,
    target: '[data-testid="trash"]',
  },
};

const componentTargets: readonly [RegExp, string][] = [
  [/^components-dialoghost--/, dialog],
  [/^components-shortcutshelpmodal--/, '[data-testid="shortcuts-help-box"]'],
  [
    /^diagrams-(createcomponentmodal|deleteconnectionmodal|embeddiagrambutton|newconnectionmodal|newviewmodal)--/,
    dialog,
  ],
  [/^inventory-renameconfirmmodal--/, dialog],
  [/^diagrams-contextmenu--/, '[data-testid="context-menu"]'],
  [/^diagrams-diagramtoolbar--/, toolbar],
  [/^components-toastcontainer--/, "div:has(> .toast-card)"],
  [/^overview-netactivityindicator--/, '[data-testid="net-activity"]'],
  [/^book-verdictpanel--/, '[role="alert"]'],
  [/^components-threads-threadspanel--/, '[data-testid="threads-panel"]'],
];

export function captureFor(story: {
  id: string;
  title: string;
  tags?: string[];
}): Capture | false {
  if (story.tags?.includes("no-vrt")) return false;
  if (story.title.startsWith("Pages/")) return pages[story.id] ?? false;

  const themes = story.tags?.includes("vrt-netrunner") ? ALL : BOTH;
  if (story.id.startsWith("overview-diagnosticsstatusbar--")) {
    return {
      themes,
      target: '[data-testid="diagnostics-status-bar"]',
      ...(story.id.endsWith("--expanded") && {
        context: '[data-testid="diagnostics-panel"]',
      }),
      ...((story.id.endsWith("--locked-project") ||
        story.id.endsWith("--view-only-project")) && {
        context: '[data-testid="lock-badge"] .dropdown-content',
      }),
    };
  }
  if (story.id.startsWith("components-threads-inboxbell--")) {
    // The bell and its open menu, which floats below it.
    return {
      themes,
      target: '[data-testid="inbox"]',
      context: '[data-testid="inbox-menu"]',
      padding: 8,
    };
  }
  if (
    story.id === "diagrams-createcomponentmodal--reuse-definition-list-open"
  ) {
    // The picker's list floats past the dialog's footer; keep all of it.
    return {
      themes,
      target: dialog,
      context: '[data-testid="definition-picker-list"]',
    };
  }
  const target = componentTargets.find(([id]) => id.test(story.id))?.[1];
  // In particular, Tour/Walk retains its original full-page comparisons.
  return target ? { themes, target } : { themes, fullPage: true };
}

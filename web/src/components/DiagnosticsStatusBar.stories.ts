import type { Meta, StoryObj } from "@storybook/svelte";
import type { DiagnosticJS } from "rhizome";
import type { ResolvedPathname } from "$app/types";
import { expect, userEvent, waitFor, within } from "storybook/test";
import DiagnosticsStatusBar from "./DiagnosticsStatusBar.svelte";
import {
  DIAGNOSTICS_LAYOUT_KEY,
  forgetDiagnosticsLayout,
} from "./modular_ui/diagnosticsLayout";
import { requestDiagnosticsPanelToggle } from "../commands/diagnosticsPanelRequest.svelte";
import { storedOnlyHere } from "../storyStorage";
import { projectLock } from "../collab/projectLock.svelte";
import { netActivity } from "../netActivity";

type StoryDiagnostic = Pick<DiagnosticJS, "code" | "message"> & {
  file?: string;
  line?: number;
};

// Two rows point at a line, one names no file (like a project-wide check), so
// the panel shows both shapes.
const sampleDiagnostics = [
  {
    code: "E002",
    message: "connection `uart-link` references undefined component `gps`",
    file: "main.hcl",
    line: 14,
  },
  {
    code: "W004",
    message: "component `motor` is missing a full_name",
    file: "main.hcl",
    line: 31,
  },
  { code: "W004", message: "component `esc` is missing a full_name" },
] satisfies StoryDiagnostic[];

const CODE_HREF = "/projects/local/demo/code" as ResolvedPathname;

const meta = {
  title: "Overview/DiagnosticsStatusBar",
  component: DiagnosticsStatusBar,
  args: {
    diagnostics: sampleDiagnostics,
    codeHref: CODE_HREF,
  },
} satisfies Meta<typeof DiagnosticsStatusBar>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Reset persisted bar state so no story inherits another story's open or
 * resized panel (the bar persists both across reloads, and stories share
 * one browser profile).
 */
function resetDiagnosticsBar(): void {
  forgetDiagnosticsLayout();
}

/** One of the bar's rendered surfaces (the panel, when expanded). */
function surface(root: Element, index: number): HTMLElement {
  const el = root.children.item(index);
  if (!el) throw new Error("status bar has no such surface");
  return el as HTMLElement;
}

export const Collapsed: Story = {
  tags: ["no-vrt"],
  args: {},
  loaders: [resetDiagnosticsBar],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = within(canvas.getByTestId("diagnostics-status-bar"));
    // Collapsed: counts only — no message preview, no expanded alert rows.
    await expect(await bar.findByText("1 error")).toBeInTheDocument();
    await expect(await bar.findByText("2 warnings")).toBeInTheDocument();
    await expect(
      bar.queryByText(/references undefined component/),
    ).not.toBeInTheDocument();
    await expect(bar.queryByRole("alert")).not.toBeInTheDocument();
    // The strictness control is part of the strip now, not the navbar: it is
    // the bar's right-hand zone, so a bar rendered on its own has to carry it.
    const level = bar.getByLabelText("Strictness");
    await expect(level).toBeInTheDocument();
    // The level list opens with a disabled "Warning level" heading (a native
    // popup draws no optgroup label on macOS), then the three levels; the
    // value never lands on the heading.
    const options = within(level).getAllByRole("option");
    await expect(options.map((o) => o.textContent)).toEqual([
      "Warning level",
      "Business",
      "Architectural",
      "Component",
    ]);
    await expect(options[0]).toBeDisabled();
    await expect(level).toHaveValue("component");
  },
};

// The compiler legitimately repeats identical diagnostics (e.g. one W003
// per unreferenced instance sharing a label path) — index-keyed rows must
// render them all instead of throwing each_key_duplicate.
const duplicateDiagnostics = [
  {
    code: "W003",
    message:
      "component `FDS` (source `FDS`) is not referenced by any connection",
  },
  {
    code: "W003",
    message:
      "component `FDS` (source `FDS`) is not referenced by any connection",
  },
] satisfies StoryDiagnostic[];

export const DuplicateDiagnostics: Story = {
  tags: ["no-vrt"],
  loaders: [resetDiagnosticsBar],
  args: {
    diagnostics: duplicateDiagnostics,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = within(canvas.getByTestId("diagnostics-status-bar"));
    await expect(await bar.findByText("2 warnings")).toBeInTheDocument();
    await userEvent.click(await bar.findByRole("button"));
    await waitFor(async () => {
      // Two expanded list rows.
      await expect(bar.getAllByRole("listitem")).toHaveLength(2);
    });
  },
};

// Without a Code page to open (no project), a location is plain text.
export const PlainLocations: Story = {
  tags: ["no-vrt"],
  loaders: [resetDiagnosticsBar],
  args: {
    codeHref: null,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = within(canvas.getByTestId("diagnostics-status-bar"));
    await userEvent.click(await bar.findByRole("button"));
    const label = await bar.findByText("main.hcl:14");
    await expect(label.tagName).toBe("SPAN");
    await expect(
      bar.queryByRole("link", { name: "main.hcl:14" }),
    ).not.toBeInTheDocument();
  },
};

export const Clean: Story = {
  tags: ["no-vrt"],
  loaders: [resetDiagnosticsBar],
  args: {
    diagnostics: [] satisfies StoryDiagnostic[],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = within(canvas.getByTestId("diagnostics-status-bar"));
    await expect(await bar.findByText("clean")).toBeInTheDocument();
    // Expanding a clean run shows the well-done message.
    await userEvent.click(await bar.findByRole("button"));
    await expect(await bar.findByText(/Well Done/)).toBeInTheDocument();
  },
};

// The strip as a project page actually renders it: all three zones at once,
// which no other story here can show. The score arrives as a prop (the app
// feeds it from the shared ProjectModel).
export const FullStrip: Story = {
  loaders: [resetDiagnosticsBar],
  args: {
    score: { overall_percentage: 72.5 },
  },
  parameters: {
    viewport: { defaultViewport: "responsive" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = within(canvas.getByTestId("diagnostics-status-bar"));
    // Far left, middle, far right. The score's *presence* is asserted rather
    // than its visibility: it is `hidden` below `sm`, and this runner's
    // viewport is phone-sized — the three zones side by side at full width is
    // what the VRT baseline of this story shows.
    const scoreBadge = await bar.findByTitle(/Architecture maturity/);
    await expect(scoreBadge).toBeInTheDocument();
    await expect(await bar.findByText("1 error")).toBeVisible();
    await expect(bar.getByLabelText("Strictness")).toBeVisible();
    // Network status docks at the far right, after the select (idle here,
    // so the saved check).
    const pill = bar.getByTestId("net-activity");
    await expect(pill).toBeInTheDocument();
    await expect(pill).toHaveAttribute("data-state", "saved");
    await expect(pill).toHaveTextContent("Project Saved");

    // The strip's toggle is a full-bleed layer *under* the content: the row is
    // capped to the panel's content edges, so a button inside it leaves the
    // gutters dead — on a screen wider than the cap they were exactly that.
    // The guards: the button spans the bar's full width (gutters included),
    // the pointer falls through the `pointer-events-none` row onto it —
    // checked at the count badge, both bar edges, and the far-right gap around
    // the controls — and the strictness select stays outside it: a `<select>`
    // inside a `<button>` is neither valid markup nor a usable control, so the
    // control itself remains its own. The button carries the pointer cursor
    // explicitly — the browser gives a bare `<button>` none.
    const toggle = bar.getByRole("button");
    await expect(getComputedStyle(toggle).cursor).toBe("pointer");
    const barBox = canvas
      .getByTestId("diagnostics-status-bar")
      .getBoundingClientRect();
    // Slim strip: ~32px (select-xs 24px + `py-1`), not the old ~40px
    // (`py-2`). Pins the vertical slimming so it cannot drift back.
    await expect(barBox.height).toBeLessThanOrEqual(34);
    await expect(barBox.height).toBeGreaterThanOrEqual(28);
    await expect(toggle.getBoundingClientRect().width).toBeCloseTo(
      barBox.width,
    );
    const hitAt = (x: number, y: number) =>
      document.elementFromPoint(x, y)?.closest("button");
    const countBadge = await bar.findByText("1 error");
    const countBox = countBadge.getBoundingClientRect();
    await expect(hitAt(countBox.x + 1, countBox.y + 1)).toBe(toggle);
    await expect(hitAt(barBox.x + 2, barBox.y + barBox.height / 2)).toBe(
      toggle,
    );
    await expect(
      hitAt(barBox.x + barBox.width - 2, barBox.y + barBox.height / 2),
    ).toBe(toggle);
    await expect(toggle.contains(bar.getByLabelText("Strictness"))).toBe(false);
  },
};

// Drives the shared `netActivity` tracker; reset around the play so no other
// story inherits a pending request.
export const LiveNetActivity: Story = {
  tags: ["no-vrt"],
  loaders: [
    resetDiagnosticsBar,
    () => {
      netActivity.reset();
    },
  ],
  parameters: {
    viewport: { defaultViewport: "responsive" },
  },
  play: async ({ canvasElement }) => {
    try {
      const canvas = within(canvasElement);
      const bar = within(canvas.getByTestId("diagnostics-status-bar"));
      // The pill is hidden below `sm`, so assert presence, not visibility.
      const pill = bar.getByTestId("net-activity");
      await expect(pill).toHaveAttribute("data-state", "saved");

      void netActivity.track(
        "http://test/api/projects/local/x/files",
        "PUT",
        () => new Promise<never>(() => {}),
      );
      await waitFor(
        async () => {
          await expect(bar.getByTestId("net-activity")).toHaveTextContent(
            "Uploading…",
          );
        },
        { timeout: 2000 },
      );
      await expect(
        within(bar.getByTestId("net-activity")).getByTestId(
          "net-activity-spinner",
        ),
      ).toBeInTheDocument();

      netActivity.reset();
      await waitFor(async () => {
        await expect(bar.getByTestId("net-activity")).toHaveAttribute(
          "data-state",
          "saved",
        );
      });

      // Keeps the error on screen: with nothing in flight it fades out.
      void netActivity.track(
        "http://test/api/projects/local/x/files",
        "PUT",
        () => new Promise<never>(() => {}),
      );
      await netActivity
        .track("http://test/api/projects/local/x/files", "GET", () =>
          Promise.reject(new TypeError("network down")),
        )
        .catch(() => undefined);
      await waitFor(async () => {
        const failed = bar.getByTestId("net-activity");
        await expect(failed).toHaveTextContent("Sync failed");
        await expect(failed).toHaveAttribute("data-error", "true");
      });
    } finally {
      netActivity.reset();
    }
  },
};

// The strip at phone width, which is where the three zones have to share one
// line. VRT captures this story at the `mobile1` viewport (320px); the play
// assertions run at the test runner's own phone-sized viewport, the same case
// one notch wider.
//
// Only Modeling publishes a score, and a static VRT build never has one, so
// this is the tightest row the bar really renders: counts on the left,
// strictness on the right, and the chevron between them. The network status
// stays hidden down here (like the score badge): phones keep the one line
// for counts, chevron and strictness.
export const NarrowStrip: Story = {
  tags: ["no-vrt"],
  loaders: [resetDiagnosticsBar],
  globals: {
    viewport: { value: "mobile1" },
  },
  parameters: {
    viewport: { defaultViewport: "mobile1" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const bar = within(canvas.getByTestId("diagnostics-status-bar"));
    await expect(await bar.findByText("2 warnings")).toBeVisible();
    // Neither zone may be pushed out of the row to make room for the other.
    await expect(bar.getByLabelText("Strictness")).toBeVisible();
    // No chevron glyph: the strip expands via its full-bleed toggle (the
    // counts + strictness are the row's visible content). The toggle itself
    // must still exist with its accessible name.
    await expect(
      bar.getByRole("button", { name: "Expand diagnostics" }),
    ).toBeVisible();
    await expect(bar.queryByText("▴")).not.toBeInTheDocument();
    await expect(bar.queryByText("▾")).not.toBeInTheDocument();
    // Network status hides below `sm`: nothing may spill past the bar's
    // own right edge, so the select still ends the row here.
    const pill = bar.getByTestId("net-activity");
    await expect(pill).not.toBeVisible();
    const rootBox = canvas
      .getByTestId("diagnostics-status-bar")
      .getBoundingClientRect();
    const selectBox = bar.getByLabelText("Strictness").getBoundingClientRect();
    await expect(selectBox.right).toBeLessThanOrEqual(rootBox.right);
  },
};

// The bar's two surfaces — the always-visible strip and the panel that pops
// over the page when it is clicked — are one component, so they are one
// colour. They used to differ: both were `bg-base-100/95` + a backdrop blur,
// so each showed 5% of whatever sat behind it, and the panel (over the page's
// canvas) read a shade greyer than the strip (over the app's own background).
export const Expanded: Story = {
  loaders: [resetDiagnosticsBar],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const root = canvas.getByTestId("diagnostics-status-bar");
    const bar = within(root);
    await expect(await bar.findByText("1 error")).toBeInTheDocument();

    // Reproduce the two backdrops the surfaces really sit on, so the baseline
    // shows the seam: in the app the panel floats over the page (base-200, the canvas ground)
    // while the strip sits on the shell's own background (base-100). The panel
    // also pops *above* the bar, so anchor the story root to the bottom of
    // the frame — otherwise it renders off-screen and the VRT captures a
    // clipped sliver.
    canvasElement.style.display = "flex";
    canvasElement.style.flexDirection = "column";
    canvasElement.style.justifyContent = "flex-end";
    canvasElement.style.height = "100vh";
    canvasElement.style.background = "var(--color-base-100)";
    const page = document.createElement("div");
    page.style.flex = "1";
    page.style.background = "var(--color-base-200)";
    canvasElement.prepend(page);

    await userEvent.click(await bar.findByRole("button"));
    // One row per diagnostic; each row reads icon, then (when it has one)
    // its location, then code, then message — the code is the monospace
    // underlined link to its spec page.
    const rows = await bar.findAllByRole("listitem");
    await expect(rows).toHaveLength(3);
    for (const row of rows) {
      const codeLink = within(row).getByRole("link", { name: /^[EW]\d+$/ });
      await expect(codeLink).toHaveTextContent(/^[EW]\d+$/);
      // Icon, then location (when present), then code: the code link is the
      // row's third element child with a location, second without one.
      const children = Array.from(row.children);
      const hasLocation =
        within(row).queryByTestId("diagnostic-location") !== null;
      await expect(children.indexOf(codeLink)).toBe(hasLocation ? 2 : 1);
      const style = getComputedStyle(codeLink);
      await expect(style.textDecorationLine).toContain("underline");
      await expect(style.fontFamily.toLowerCase()).toContain("mono");
    }
    // The location sits before the code and opens the Code page at its line;
    // a diagnostic without a file has none.
    const [first, , last] = rows;
    if (!first || !last) throw new Error("three rows expected");
    const location = within(first).getByRole("link", {
      name: "main.hcl:14",
    });
    await expect(Array.from(first.children).indexOf(location)).toBe(1);
    await expect(location).toHaveAttribute(
      "href",
      `${CODE_HREF}?file=main.hcl&line=14`,
    );
    await expect(Array.from(last.children)).toHaveLength(3);

    const panel = surface(root, 0);
    const background = (el: Element) => getComputedStyle(el).backgroundColor;
    await expect(background(panel)).toBe(background(root));
    // A backdrop blur on an opaque surface is dead weight, and it is the tell
    // that a surface is meant to be glass.
    await expect(getComputedStyle(panel).backdropFilter).toBe("none");
    await expect(getComputedStyle(root).backdropFilter).toBe("none");
  },
};

// The expanded panel opens at its persisted height with a resize handle on
// its top edge. Opens through a click (like the other expanding stories),
// because seeding open state through the store loader races the static
// build's first mount; the persisted-open path itself is pinned by e2e
// (expand → reload → still open). Dragging and the keyboard are e2e's job
// too (pointer capture + reload persistence need a real page).
export const ResizablePanel: Story = {
  // VRT duplicate of Expanded (byte-identical baselines): same expanded
  // panel with slider. Play still runs in vitest.
  tags: ["no-vrt"],
  loaders: [resetDiagnosticsBar],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const root = canvas.getByTestId("diagnostics-status-bar");
    const bar = within(root);
    await expect(await bar.findByText("1 error")).toBeInTheDocument();

    // Same bottom-anchoring as Expanded: the panel pops *above* the bar,
    // so without a page above it the story renders off-screen and VRT
    // captures a clipped sliver.
    canvasElement.style.display = "flex";
    canvasElement.style.flexDirection = "column";
    canvasElement.style.justifyContent = "flex-end";
    canvasElement.style.height = "100vh";
    canvasElement.style.background = "var(--color-base-100)";
    const page = document.createElement("div");
    page.style.flex = "1";
    page.style.background = "var(--color-base-200)";
    canvasElement.prepend(page);

    await userEvent.click(await bar.findByRole("button"));
    const panel = canvas.getByTestId("diagnostics-panel");
    await expect(panel).toBeVisible();
    // Fixed persisted height (border-box, so the 1px top border is inside
    // the 256, give or take sub-pixel rounding).
    await expect(panel.getBoundingClientRect().height).toBeCloseTo(256, 0);

    const slider = bar.getByRole("slider", {
      name: "Resize diagnostics panel",
    });
    await expect(slider).toBeVisible();
    await expect(slider.getAttribute("aria-valuenow")).toBe("256");
    await expect(slider.getAttribute("aria-valuemin")).toBe("96");
    await expect(slider.getAttribute("aria-valuemax")).toBe("1000");
    await expect(slider.getAttribute("aria-orientation")).toBe("vertical");

    // The panel carries the shared pane header: title plus its own hide
    // control, which collapses through the same persisted flag as the
    // strip toggle. Ends open (re-expanded) so the baseline shows it.
    await expect(
      bar.getByRole("heading", { name: "Diagnostics" }),
    ).toBeVisible();
    await userEvent.click(
      bar.getByRole("button", { name: "Hide Diagnostics" }),
    );
    await expect(panel).not.toBeVisible();
    await userEvent.click(
      bar.getByRole("button", { name: "Expand diagnostics" }),
    );
    // Re-query: the panel is inside an `{#if expanded}`, so hiding destroyed
    // the node — the reference captured above is detached, not hidden.
    await expect(canvas.getByTestId("diagnostics-panel")).toBeVisible();
  },
};

// Someone else holds the project: the lock sits right of the strictness
// select, and its popup (opened by a click, anchored above the bar) names the
// holder in full — the long name pins the wider popup. Seeds the lock in
// `beforeEach` and resets it on unmount, so the VRT capture taken after the
// play function still shows it.
export const LockedProject: Story = {
  args: { diagnostics: [] },
  beforeEach: () => {
    projectLock.me = "alice";
    projectLock.lockedBy = "bob-the-builder@construction-site.example.com";
    return () => {
      projectLock.stop();
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Bottom-anchor like Expanded: the popup opens above the bar.
    canvasElement.style.display = "flex";
    canvasElement.style.flexDirection = "column";
    canvasElement.style.justifyContent = "flex-end";
    canvasElement.style.height = "100vh";
    canvasElement.style.background = "var(--color-base-200)";
    const badge = await canvas.findByTestId("lock-badge");
    await userEvent.click(within(badge).getByRole("button"));
    // The holder's name is its own (mono) span inside the heading.
    const holder = await canvas.findByText(
      "bob-the-builder@construction-site.example.com",
    );
    // daisyUI fades the popup in (visibility + opacity transition), so wait
    // for it rather than asserting on the first frame after the click.
    await waitFor(() => expect(holder).toBeVisible());
    // Someone else's lock cannot be freed here: no unlock affordance.
    await expect(
      canvas.queryByRole("button", { name: "Unlock" }),
    ).not.toBeInTheDocument();
  },
};

// A Viewer (database mode): nobody holds the project, but the caller may
// only read it, so the badge shows an eye and the popup says why the
// editors stay read-only.
export const ViewOnlyProject: Story = {
  args: { diagnostics: [] },
  beforeEach: () => {
    projectLock.me = "alice";
    projectLock.role = "viewer";
    return () => {
      projectLock.stop();
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvasElement.style.display = "flex";
    canvasElement.style.flexDirection = "column";
    canvasElement.style.justifyContent = "flex-end";
    canvasElement.style.height = "100vh";
    canvasElement.style.background = "var(--color-base-200)";
    const badge = await canvas.findByTestId("lock-badge");
    const trigger = within(badge).getByRole("button", { name: "View only" });
    await userEvent.click(trigger);
    const heading = await canvas.findByText("View only", { selector: "p" });
    await waitFor(() => expect(heading).toBeVisible());
    await expect(canvas.queryByText("Not locked")).not.toBeInTheDocument();
  },
};

// While holding the lock, the menu offers an immediate unlock next to
// Rename — a DaisyUI warning button, so it reads as the destructive action
// without shouting in either theme.
export const LockedByMe: Story = {
  args: { diagnostics: [] },
  tags: ["no-vrt"],
  play: async ({ canvasElement }) => {
    projectLock.me = "alice";
    projectLock.lockedBy = "alice";
    projectLock.lockedByYou = true;
    try {
      const canvas = within(canvasElement);
      const badge = await canvas.findByTestId("lock-badge");
      // Open the holder menu first: the Unlock action lives inside the
      // dropdown, like Rename.
      await userEvent.click(within(badge).getByRole("button"));
      await expect(
        await canvas.findByText(/Locked by you/),
      ).toBeInTheDocument();
      const unlock = await canvas.findByRole("button", { name: "Unlock" });
      await expect(unlock).toBeInTheDocument();
      await expect(unlock.className).toContain("btn-warning");
    } finally {
      projectLock.stop();
    }
  },
};

/** Puts the bar at the bottom of a full-height page, as on a project page. */
function atTheBottom(canvasElement: HTMLElement): void {
  canvasElement.style.display = "flex";
  canvasElement.style.flexDirection = "column";
  canvasElement.style.justifyContent = "flex-end";
  canvasElement.style.height = "100vh";
  const page = document.createElement("div");
  page.style.flex = "1";
  canvasElement.prepend(page);
}

/** Drags the panel's top edge to `y`, in steps, as a mouse would. */
async function dragEdgeTo(slider: HTMLElement, y: number): Promise<void> {
  const box = slider.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const from = box.top + box.height / 2;
  await userEvent.pointer([
    {
      keys: "[MouseLeft>]",
      target: slider,
      coords: { clientX: x, clientY: from },
    },
    ...[1, 2, 3, 4, 5].map((step) => ({
      target: slider,
      coords: { clientX: x, clientY: from + ((y - from) * step) / 5 },
    })),
    {
      keys: "[/MouseLeft]",
      target: slider,
      coords: { clientX: x, clientY: y },
    },
  ]);
}

/** The panel's top edge is dragged and moved by keys, between a few rows
 * and 70% of the window, and the open panel and its height are kept for the
 * next visit. The palette's toggle opens and closes it, and the bar stays. */
export const ResizesAndRemembers: Story = {
  tags: ["no-vrt"],
  beforeEach: () =>
    storedOnlyHere(
      DIAGNOSTICS_LAYOUT_KEY,
      JSON.stringify({ height: 256, expanded: false }),
    ),
  play: async ({ canvasElement }) => {
    atTheBottom(canvasElement);
    const canvas = within(canvasElement);
    const bar = within(canvas.getByTestId("diagnostics-status-bar"));
    const height = () =>
      canvas.getByTestId("diagnostics-panel").getBoundingClientRect().height;
    const stored = () =>
      JSON.parse(localStorage.getItem(DIAGNOSTICS_LAYOUT_KEY) ?? "{}") as {
        height?: number;
        expanded?: boolean;
      };

    requestDiagnosticsPanelToggle();
    await expect(await canvas.findByTestId("diagnostics-panel")).toBeVisible();
    await waitFor(() => expect(stored().expanded).toBe(true));
    const slider = bar.getByRole("slider", {
      name: "Resize diagnostics panel",
    });

    const before = height();
    await dragEdgeTo(slider, slider.getBoundingClientRect().top - 100);
    await expect(height()).toBeGreaterThan(before + 80);
    await dragEdgeTo(slider, window.innerHeight + 500);
    await expect(height()).toBeCloseTo(96, -1);
    await dragEdgeTo(slider, 0);
    await expect(Math.abs(height() - window.innerHeight * 0.7)).toBeLessThan(2);

    const top = height();
    slider.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(height()).toBeLessThan(top);
    const lowered = height();
    await userEvent.keyboard("{ArrowUp}");
    await expect(height()).toBeGreaterThan(lowered);
    await waitFor(() => expect(stored().height).toBeCloseTo(height(), -1));

    requestDiagnosticsPanelToggle();
    await waitFor(() =>
      expect(canvas.queryByTestId("diagnostics-panel")).toBeNull(),
    );
    await expect(canvas.getByTestId("diagnostics-status-bar")).toBeVisible();
    await waitFor(() => expect(stored().expanded).toBe(false));
  },
};

/** A visit after the panel was left open opens it again. */
export const OpensAsItWasLeft: Story = {
  tags: ["no-vrt"],
  beforeEach: () =>
    storedOnlyHere(
      DIAGNOSTICS_LAYOUT_KEY,
      JSON.stringify({ height: 300, expanded: true }),
    ),
  play: async ({ canvasElement }) => {
    atTheBottom(canvasElement);
    const canvas = within(canvasElement);
    const panel = await canvas.findByTestId("diagnostics-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getBoundingClientRect().height).toBeCloseTo(300, 0);
    await expect(
      canvas.getByRole("button", { name: "Collapse diagnostics" }),
    ).toHaveAttribute("aria-expanded", "true");
  },
};

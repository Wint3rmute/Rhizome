import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import {
  CINEMATIC_STORAGE_KEY,
  setCinematicEnabled,
} from "../../../../../CinematicState.svelte";
import { storyProject } from "../../../../../storyProject";
import { storedOnlyHere } from "../../../../../storyStorage";
import {
  canvasOf,
  centerOf,
  pinCanvasSize,
  placeCheckbox,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Placing and hiding components: a parent placed later goes around its parts,
// a connection between hidden parts is drawn between the boxes that hold
// them, and the Viewer's tilted canvas still pans under the pointer.
const NESTED = `component "leaf" {
  leaf = true
}
component "mid" {
  instance "kid" { source = "leaf" }
}
component "top" {
  instance "middle" { source = "mid" }
  instance "sibling" { source = "leaf" }
}
system "app" {
  instance "top" { source = "top" }
}
`;

const PROJECTED = (part: string) => `protocol "sig" {}
component "sense" {
  leaf = true
  port "out" {
    protocol = "sig"
    role     = "provider"
  }
}
component "mod-a" {
  instance "${part}" { source = "sense" }
}
component "mod-c" {
  instance "sen-c" { source = "sense" }
}
system "bench" {
  instance "A" { source = "mod-a" }
  instance "C" { source = "mod-c" }
  connection "low-link" {
    from = "A/${part}/out"
    to   = "C/sen-c/out"
  }
}
`;

// A and C placed, with a spot for the connection's end on A's edge.
const BENCH_VIEW = `view "bench" {
  system = "bench"
  node "bench/A" {
    x = 100
    y = 200
    width = 240
    height = 160
    port "sen-a/out" {
      side   = "bottom"
      offset = 0.25
    }
  }
  node "bench/C" {
    x = 600
    y = 200
    width = 240
    height = 160
  }
}
`;

const nested = storyProject("Placed components", {
  "main.hcl": NESTED,
  "views/app.hcl": `view "app" {
  system = "app"
  node "app/top/middle/kid" {
    x = 100
    y = 200
    width = 100
    height = 100
  }
  node "app/top/sibling" {
    x = 500
    y = 260
    width = 100
    height = 100
  }
}
`,
});
const projected = storyProject("Projected spots", {
  "main.hcl": PROJECTED("sen-a"),
  "views/bench.hcl": BENCH_VIEW,
});
const renamed = storyProject("Renamed part", {
  "main.hcl": PROJECTED("sen-b"),
  "views/bench.hcl": BENCH_VIEW,
});

const meta = {
  title: "Pages/Diagrams/Placed Components",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  // The Viewer's switch is app-wide: start and leave every story untilted.
  beforeEach: () => {
    const restore = storedOnlyHere(CINEMATIC_STORAGE_KEY, "false");
    setCinematicEnabled(false);
    return () => {
      setCinematicEnabled(false);
      restore();
    };
  },
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The boxes of the nodes in a view file, by path. */
function boxesOf(hcl: string): Record<string, Box> {
  const boxes: Record<string, Box> = {};
  const re =
    /node "([^"]+)" \{[^}]*?x\s*=\s*(-?[\d.]+)\s+y\s*=\s*(-?[\d.]+)\s+width\s*=\s*(-?[\d.]+)\s+height\s*=\s*(-?[\d.]+)/g;
  for (const m of hcl.matchAll(re)) {
    boxes[m[1] ?? ""] = {
      x: Number(m[2]),
      y: Number(m[3]),
      width: Number(m[4]),
      height: Number(m[5]),
    };
  }
  return boxes;
}

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const tree = () => within(page.getByTestId("model-browser"));
  return {
    page,
    user,
    tree,
    badge: () => page.queryByTestId("projected-badge-low-link"),
    edges: () =>
      canvasElement.querySelectorAll('[data-testid="diagram-edge"]').length,
  };
}

export const HoverDiagnostics: Story = {
  args: { projectId: nested.id, requestedView: "app.hcl" },
  loaders: [() => nested.seed()],
  play: async ({ canvasElement }) => {
    const { user, page } = await open(canvasElement);
    await user.hover(placedNode(canvasElement, "sibling"));
    const popup = await page.findByTestId("diagram-diagnostics");
    await expect(popup.querySelector(".popup-header")).toHaveTextContent(
      "sibling",
    );
    await expect(
      within(popup).getByRole("link", { name: "W004" }),
    ).toBeVisible();
    await expect(within(popup).queryByTestId("diagnostic-location")).toBeNull();
  },
};

/** A parent placed after its parts goes around all of them, also those
 * further down. */
export const ParentSurrounds: Story = {
  args: { projectId: nested.id, requestedView: "app.hcl" },
  loaders: [() => nested.seed()],
  play: async ({ canvasElement }) => {
    const { user, tree } = await open(canvasElement);
    await user.click(tree().getByRole("button", { name: "Expand all" }));
    await user.click(placeCheckbox(canvasElement, "top"));
    let boxes: Record<string, Box> = {};
    await waitFor(async () => {
      boxes = boxesOf(await nested.read("views/app.hcl"));
      await expect(boxes["app/top"]).toBeDefined();
    });
    const top = boxes["app/top"];
    if (!top) throw new Error("top was not saved");
    for (const inner of ["app/top/middle/kid", "app/top/sibling"]) {
      const box = boxes[inner];
      if (!box) throw new Error(`${inner} is gone`);
      await expect(top.x).toBeLessThan(box.x);
      await expect(top.y).toBeLessThan(box.y);
      await expect(top.x + top.width).toBeGreaterThan(box.x + box.width);
      await expect(top.y + top.height).toBeGreaterThan(box.y + box.height);
    }
  },
};

/** Placing the parts moves the line onto their own ports, and hiding one
 * moves it back; the spot on the holder's edge stays the holder's. */
export const ProjectedSpots: Story = {
  args: { projectId: projected.id, requestedView: "bench.hcl" },
  loaders: [() => projected.seed()],
  play: async ({ canvasElement }) => {
    const { page, user, tree, badge, edges } = await open(canvasElement);
    const row = await page.findByTestId("connection-row-low-link");
    const box = () => within(row).getByRole("checkbox");
    await waitFor(() => expect(badge()).toBeInTheDocument());

    await user.click(tree().getByRole("button", { name: "Expand all" }));
    await user.click(placeCheckbox(canvasElement, "sen-a"));
    await user.click(placeCheckbox(canvasElement, "sen-c"));
    await waitFor(() => expect(badge()).toBeNull());
    await expect(box()).toBeChecked();
    await expect(edges()).toBe(1);
    await waitFor(async () =>
      expect(await projected.read("views/bench.hcl")).toContain(
        "bench/A/sen-a",
      ),
    );
    const saved = await projected.read("views/bench.hcl");
    await expect(saved).toContain('port "sen-a/out"');
    await expect(saved).not.toContain('port "out"');

    await user.click(placeCheckbox(canvasElement, "sen-a"));
    await waitFor(() => expect(badge()).toBeInTheDocument());
    await expect(box()).toBeChecked();
    await expect(edges()).toBe(1);
  },
};

/** A spot left by a part that was renamed is kept but does no harm. */
export const SpotOfARenamedPart: Story = {
  args: { projectId: renamed.id, requestedView: "bench.hcl" },
  loaders: [() => renamed.seed()],
  play: async ({ canvasElement }) => {
    const { user, badge, edges } = await open(canvasElement);
    await waitFor(() => expect(badge()).toBeInTheDocument());
    await expect(edges()).toBe(1);
    // A save of the view keeps the spot.
    await user.click(placedNode(canvasElement, "A"));
    await user.keyboard("{ArrowDown}");
    await waitFor(async () =>
      expect(await renamed.read("views/bench.hcl")).toMatch(/y\s*=\s*210/),
    );
    await expect(await renamed.read("views/bench.hcl")).toContain(
      'port "sen-a/out"',
    );
  },
};

async function openViewer(canvasElement: HTMLElement) {
  const opened = await open(canvasElement);
  const { page, user } = opened;
  const browser = within(page.getByTestId("modeling-pane-left"));
  const canvas = canvasOf(canvasElement);
  await user.click(browser.getByRole("button", { name: "Cinematic settings" }));
  await expect(page.getByTestId("viewer-panel")).toBeVisible();
  // user-event can't press Home or End on a slider: set its end directly.
  const press = async (id: string, key: "Home" | "End") => {
    const slider = page.getByTestId<HTMLInputElement>(id);
    await fireEvent.input(slider, {
      target: { value: key === "Home" ? slider.min : slider.max },
    });
  };
  const toggle = browser.getByTestId("viewer-cinematic-toggle");
  return { ...opened, browser, canvas, press, toggle };
}

/** The Viewer's settings tilt the canvas and set the slabs under the boxes. */
export const CinematicSettings: Story = {
  args: { projectId: projected.id, requestedView: "bench.hcl" },
  loaders: [() => projected.seed()],
  play: async ({ canvasElement }) => {
    const { page, user, canvas, press, toggle } =
      await openViewer(canvasElement);
    const slabs = () =>
      canvas.querySelectorAll('[data-testid="diagram-node-slab"]');
    const value = (id: string) =>
      page.getByTestId(`${id}-value`).textContent.trim();

    // The switch is in the browser, not on the toolbar.
    await expect(
      within(page.getByTestId("diagram-toolbar")).queryByRole("button", {
        name: /Cinematic/,
      }),
    ).toBeNull();
    await expect(toggle).not.toBeChecked();
    await expect(canvas).not.toHaveClass("diagram-cinematic");
    await user.click(toggle);
    await expect(canvas).toHaveClass("diagram-cinematic");
    await waitFor(() =>
      expect(getComputedStyle(canvas).transform).not.toBe("none"),
    );
    await waitFor(() => expect(slabs().length).toBeGreaterThan(0));
    await expect(Number(slabs()[0]?.getAttribute("opacity"))).toBeCloseTo(
      0.15,
      2,
    );

    await press("viewer-rotate-x", "Home");
    await expect(value("viewer-rotate-x")).toBe("0°");
    await expect(canvas.getAttribute("style")).toMatch(/--cinematic-rx: 0deg/);
    await press("viewer-rotate-z", "Home");
    await expect(value("viewer-rotate-z")).toBe("-90°");
    await expect(canvas.getAttribute("style")).toMatch(
      /--cinematic-rz: -90deg/,
    );
    await press("viewer-depth", "Home");
    await expect(value("viewer-depth")).toBe("0px");
    await waitFor(() => expect(slabs().length).toBe(0));
    await press("viewer-depth", "End");
    await expect(value("viewer-depth")).toBe("10px");
    await waitFor(() => expect(slabs().length).toBeGreaterThan(0));
    await press("viewer-opacity", "Home");
    await expect(value("viewer-opacity")).toBe("0.00");
    await expect(slabs()[0]).toHaveAttribute("opacity", "0");
    await press("viewer-opacity", "End");
    await expect(value("viewer-opacity")).toBe("1.00");
    await expect(slabs()[0]).toHaveAttribute("opacity", "1");
    await press("viewer-scale", "End");
    await expect(value("viewer-scale")).toBe("1.50");
    await expect(canvas.getAttribute("style")).toMatch(
      /--cinematic-scale: 1\.5/,
    );
  },
};

/** A Space drag moves the tilted and scaled drawing with the pointer. */
export const CinematicPan: Story = {
  args: { projectId: projected.id, requestedView: "bench.hcl" },
  loaders: [() => projected.seed()],
  play: async ({ canvasElement }) => {
    const { page, user, canvas, press, toggle } =
      await openViewer(canvasElement);
    await user.click(toggle);
    await press("viewer-scale", "End");
    await waitFor(() =>
      expect(getComputedStyle(canvas).transform).not.toBe("none"),
    );
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        page.queryByTestId("viewer-panel")?.checkVisibility() ?? false,
      ).toBe(false),
    );
    // Panning under the tilt: the box under the pointer goes where the
    // pointer goes.
    const label = () =>
      [...canvas.querySelectorAll("text")].find(
        (t) => t.textContent.trim() === "C",
      );
    // Wait for the tilt and the panel to settle.
    const settled = async () => {
      let last = "";
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const now = JSON.stringify(rectOf(label() ?? canvas));
        if (now === last) return;
        last = now;
      }
    };
    await settled();
    // From the middle of the untilted frame around the canvas: the canvas's
    // own box grows past the window when scaled up.
    const area = rectOf(canvas.parentElement ?? canvas);
    const start = {
      clientX: area.x + area.width / 2,
      clientY: area.y + area.height / 2,
    };
    const before = centerOf(rectOf(label() ?? canvas));
    const target = document.elementFromPoint(start.clientX, start.clientY);
    if (!target) throw new Error("nothing at that spot");
    await user.pointer([{ target, coords: start }, "[MouseLeft]"]);
    await user.keyboard("[Space>]");
    await user.pointer([
      { target, coords: start },
      "[MouseLeft>]",
      {
        target,
        coords: { clientX: start.clientX + 60, clientY: start.clientY + 20 },
      },
      {
        target,
        coords: { clientX: start.clientX + 120, clientY: start.clientY + 40 },
      },
      "[/MouseLeft]",
    ]);
    await user.keyboard("[/Space]");
    await waitFor(async () => {
      const after = centerOf(rectOf(label() ?? canvas));
      await expect(
        Math.hypot(after.x - before.x - 120, after.y - before.y - 40),
      ).toBeLessThan(2);
    });
  },
};

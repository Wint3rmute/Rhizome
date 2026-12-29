import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { dialogState } from "../../../../../DialogState.svelte";
import { storyProject } from "../../../../../storyProject";
import {
  buttonByLabel,
  canvasOf,
  canvasTexts,
  centerOf,
  pinCanvasSize,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Ports on the Modeling page: where a dragged dot is kept, and which ports a
// view shows.
const node = (path: string, x: number, y: number, w = 160, h = 100) =>
  `  node "${path}" {\n    x = ${String(x)}\n    y = ${String(y)}\n    width = ${String(w)}\n    height = ${String(h)}\n  }\n`;
const view = (system: string, nodes: string) =>
  `view "${system}" {\n  system = "${system}"\n${nodes}}\n`;

const SENSOR_HUB = `component "sensor" {
  leaf = true
  port "data" {
    protocol = "mqtt"
    role     = "provider"
  }
}

component "hub" {
  leaf = true
  port "in" {
    protocol = "mqtt"
    role     = "consumer"
  }
}

system "demo" {
  instance "sensor" { source = "sensor" }
  instance "hub" { source = "hub" }

  connection "link" {
    from = "sensor/data"
    to   = "hub/in"
  }
}
`;

const linked = storyProject("Port drag", {
  "main.hcl": SENSOR_HUB,
  "views/demo.hcl": view(
    "demo",
    node("demo/sensor", 100, 300) + node("demo/hub", 600, 300),
  ),
});

// The same, with the sensor's port placed by hand on its top side.
const placed = storyProject("Port resize", {
  "main.hcl": SENSOR_HUB,
  "views/demo.hcl": view(
    "demo",
    node("demo/sensor", 100, 300, 200, 100).replace(
      "  }\n",
      '\n    port "data" {\n      side   = "top"\n      offset = 0.25\n    }\n  }\n',
    ) + node("demo/hub", 600, 300),
  ),
});

// The same, with the hub a little lower, so that the line has two bends.
const bent = storyProject("Connection drag", {
  "main.hcl": SENSOR_HUB,
  "views/demo.hcl": view(
    "demo",
    node("demo/sensor", 100, 300) + node("demo/hub", 600, 340),
  ),
});

// `svc` forwards its port `api` to `proxy` inside it.
const proxied = storyProject("Proxy port drag", {
  "main.hcl": `protocol "sig" {}
component "leaf" {
  leaf = true
  port "http" {
    protocol = "sig"
    role     = "provider"
  }
}
component "svc" {
  port "api" { external = true }
  instance "proxy" { source = "leaf" }
  connection "api-delegation" {
    from = "./api"
    to   = "proxy/http"
  }
}
component "user" {
  leaf = true
  port "out" {
    protocol = "sig"
    role     = "consumer"
  }
}
system "app" {
  instance "user" { source = "user" }
  instance "svc" { source = "svc" }
  connection "forecast" {
    from = "user/out"
    to   = "svc/api"
  }
}
`,
  "views/app.hcl": view(
    "app",
    node("app/user", 0, 300) + node("app/svc", 400, 300),
  ),
});

// `low-link` joins parts of `A` and `C`, which are drawn closed: it is
// projected onto their borders.
const projected = storyProject("Projected port drag", {
  "main.hcl": `protocol "sig" {}
component "sense" {
  leaf = true
  port "out" {
    protocol = "sig"
    role     = "provider"
  }
}
component "mod-a" {
  instance "sen-a" { source = "sense" }
}
component "mod-c" {
  instance "sen-c" { source = "sense" }
}
system "bench" {
  instance "A" { source = "mod-a" }
  instance "C" { source = "mod-c" }
  connection "low-link" {
    from = "A/sen-a/out"
    to   = "C/sen-c/out"
  }
}
`,
  "views/bench.hcl": view(
    "bench",
    node("bench/A", 100, 300) + node("bench/C", 600, 300),
  ),
});

// Only `bus` is connected.
const unconnected = storyProject("Port visibility", {
  "main.hcl": `component "alpha" {
  leaf = true
  port "api" {
    protocol = "p"
    role     = "provider"
  }
  port "debug" {
    protocol = "p"
  }
  port "bus" {
    protocol = "p"
  }
}

component "beta" {
  leaf = true
  port "sink" {
    protocol = "p"
  }
}

system "demo" {
  instance "alpha" { source = "alpha" }
  instance "beta" { source = "beta" }

  connection "wire" {
    from = "alpha/bus"
    to   = "beta/sink"
  }
}
`,
  "views/demo.hcl": view(
    "demo",
    node("demo/alpha", 100, 300) + node("demo/beta", 600, 300),
  ),
});

const meta = {
  title: "Pages/Diagrams/Port Edits",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: linked.id },
  loaders: [() => linked.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const user = userEvent.setup();
  const canvas = canvasOf(canvasElement);
  return {
    page: within(canvasElement),
    user,
    select: (label: string) => user.click(buttonByLabel(canvasElement, label)),
    /** The dot of the port `label` on the selected box, once it can be held. */
    dot: (label: string) =>
      waitFor(() => {
        const port = [
          ...canvas.querySelectorAll('[data-testid="diagram-port"]'),
        ].find((p) => p.textContent.includes(label));
        if (!port?.querySelector('[data-testid="diagram-port-pin"]'))
          throw new Error(`no pin for ${label}`);
        const circle = port.querySelector("circle");
        if (!circle) throw new Error(`no dot for ${label}`);
        return circle;
      }),
    drag: async (from: Element, dx: number, dy: number) => {
      const start = centerOf(rectOf(from));
      const at = (t: number) => ({
        clientX: start.x + dx * t,
        clientY: start.y + dy * t,
      });
      await user.pointer([
        { target: from, coords: at(0) },
        "[MouseLeft>]",
        { target: canvas, coords: at(0.5) },
        { target: canvas, coords: at(1) },
        "[/MouseLeft]",
      ]);
    },
  };
}

/** A dragged port keeps its spot in the view file, and undo takes it out. */
export const DragAPort: Story = {
  play: async ({ canvasElement }) => {
    const { user, select, dot, drag } = await open(canvasElement);
    await select("sensor");
    await drag(await dot("data"), 0, 60);
    await linked.saves(/port "data"/, "views/demo.hcl");
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () =>
      expect(await linked.read("views/demo.hcl")).not.toContain('port "data"'),
    );
  },
};

/** A dragged connection takes both its ports along and levels them, which one
 * undo takes back. */
export const DragAConnection: Story = {
  args: { projectId: bent.id },
  loaders: [() => bent.seed()],
  play: async ({ canvasElement }) => {
    const { user, drag } = await open(canvasElement);
    const line = await waitFor(() => {
      const found = canvasElement.querySelector(
        '[data-testid="diagram-connection-label"]',
      );
      if (!found) throw new Error("no connection");
      return found;
    });
    await drag(line, 0, 20);
    await bent.saves(/port "in"/, "views/demo.hcl");
    const saved = await bent.read("views/demo.hcl");
    const [data, into] = [...saved.matchAll(/offset = ([\d.]+)/g)].map(
      (match) => Number(match[1]),
    );
    // The boxes are 100 high, and the hub starts 40 below the sensor.
    await expect((data ?? 0) * 100).toBeCloseTo((into ?? 0) * 100 + 40, 1);
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () =>
      expect(await bent.read("views/demo.hcl")).not.toContain("offset"),
    );
  },
};

/** Growing a box keeps its hand-placed port where it is, rather than
 * stretching it along with the box. */
export const ResizeKeepsPlacedPorts: Story = {
  args: { projectId: placed.id },
  loaders: [() => placed.seed()],
  play: async ({ canvasElement }) => {
    const { select, dot, drag } = await open(canvasElement);
    await select("sensor");
    const sensor = placedNode(canvasElement, "sensor");
    const before = rectOf(sensor);
    const spot = centerOf(rectOf(await dot("data")));
    const corner = sensor.querySelectorAll(
      '[data-testid="diagram-resize-handle"]',
    )[7];
    if (!corner) throw new Error("no bottom-right resize handle");
    await drag(corner, 120, 40);
    await waitFor(() =>
      expect(rectOf(placedNode(canvasElement, "sensor")).width).toBeGreaterThan(
        before.width + 60,
      ),
    );
    const after = centerOf(rectOf(await dot("data")));
    await expect(Math.abs(after.x - spot.x)).toBeLessThan(2);
    await expect(Math.abs(after.y - spot.y)).toBeLessThan(2);
  },
};

/** So does the dot of a port that forwards inward. */
export const DragAProxyPort: Story = {
  args: { projectId: proxied.id },
  loaders: [() => proxied.seed()],
  play: async ({ canvasElement }) => {
    const { select, dot, drag } = await open(canvasElement);
    await select("svc");
    await drag(await dot("api"), 0, 60);
    await proxied.saves(/port "api"/, "views/app.hcl");
  },
};

/** And the dot of a projected port, which starts no connection. */
export const DragAProjectedPort: Story = {
  args: { projectId: projected.id },
  loaders: [() => projected.seed()],
  play: async ({ canvasElement }) => {
    const { page, user, select, dot, drag } = await open(canvasElement);
    await select("A");
    // Dropped on the other box, a real port would open the new connection
    // dialog.
    const from = centerOf(rectOf(await dot("sen-a/out")));
    const to = centerOf(rectOf(placedNode(canvasElement, "C")));
    await user.keyboard("{Alt>}");
    await drag(await dot("sen-a/out"), to.x - from.x, to.y - from.y);
    await user.keyboard("{/Alt}");
    await expect(page.queryByTestId("new-connection-modal")).toBeNull();
    await drag(await dot("sen-a/out"), 0, 60);
    await projected.saves(/port "sen-a\/out"/, "views/bench.hcl");
    await expect(await projected.read("views/bench.hcl")).not.toContain(
      `connection "sen-a`,
    );
  },
};

/** An unconnected port is shown in the view from the tree; a connected one
 * always is. A port added in the inspector is shown at once, untyped. */
export const ShowPorts: Story = {
  args: { projectId: unconnected.id },
  loaders: [() => unconnected.seed()],
  play: async ({ canvasElement }) => {
    const { page, user, select } = await open(canvasElement);
    const tree = within(page.getByTestId("model-browser"));
    const drawn = (name: string) => canvasTexts(canvasElement).includes(name);
    await waitFor(() => expect(drawn("bus")).toBe(true));
    await expect(drawn("api")).toBe(false);
    const api = tree.getByRole("button", { name: "Show port api" });
    const bus = tree.getByRole("button", { name: "Show port bus" });
    await expect(api).toHaveAttribute("aria-pressed", "false");
    await expect(bus).toHaveAttribute("aria-pressed", "true");
    await expect(bus).toBeDisabled();

    await user.click(api);
    await waitFor(() => expect(drawn("api")).toBe(true));
    await expect(drawn("debug")).toBe(false);
    await unconnected.saves(/port "api"/, "views/demo.hcl");
    await user.click(tree.getByRole("button", { name: "Show port api" }));
    await waitFor(() => expect(drawn("api")).toBe(false));

    await select("alpha");
    await user.click(page.getByRole("button", { name: "+ Add Port" }));
    await waitFor(() => expect(dialogState.current?.kind).toBe("prompt"));
    dialogState.answer("extra");
    await waitFor(() => expect(drawn("extra")).toBe(true));
    await expect(
      page.getAllByTestId("node-inspector-port-protocol").at(-1),
    ).toHaveValue("");
  },
};

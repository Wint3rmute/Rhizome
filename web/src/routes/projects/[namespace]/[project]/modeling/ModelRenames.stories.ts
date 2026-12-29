import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  canvasOf,
  canvasTexts,
  pinCanvasSize,
  placeCheckbox,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Renaming a placed component or a port on the Modeling page: the open view
// and a view that is not open follow the new name, and undo puts the model
// and that view back byte for byte.
const INSTANCES = `component "box" {
  leaf = true
  port "x" {}
}

component "pair" {
  instance "l" { source = "box" }
}

system "home" {
  instance "p" { source = "pair" }
  instance "solo" { source = "box" }
}
`;

const INSTANCES_OTHER = `view "other" {
  system = "home"

  filter {
    components = ["p", "solo"]
  }

  node "home/p" {
    x = 200
    y = 100
  }

  node "home/p/l" {
    x = 220
    y = 140

    port "x" {
      side = "left"
    }
  }
}
`;

const PORTS = `component "router" {
  leaf = true
  port "link-thinkcentre" {}
  port "wifi" {}
}

component "thinkcentre" {
  leaf = true
  port "eth" {}
}

system "homelab" {
  instance "router" { source = "router" }
  instance "thinkcentre" { source = "thinkcentre" }

  connection "ethernet" {
    from = "thinkcentre/eth"
    to   = "router/link-thinkcentre"
  }
}
`;

const PORTS_OTHER = `view "other" {
  system = "homelab"

  node "homelab/router" {
    x = 0
    y = 0

    port "link-thinkcentre" {
      side   = "left"
      offset = 0.25
    }
  }
}
`;

const instances = storyProject("Instance rename", {
  "main.hcl": INSTANCES,
  "views/other.hcl": INSTANCES_OTHER,
  "views/main.hcl":
    'view "main" {\n  system = "home"\n\n  filter {\n    components = ["p"]\n  }\n}\n',
});
const ports = storyProject("Port rename", {
  "main.hcl": PORTS,
  "views/other.hcl": PORTS_OTHER,
  "views/main.hcl": 'view "main" {\n  system = "homelab"\n}\n',
});

const meta = {
  title: "Pages/Diagrams/Model Renames",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { requestedView: "main.hcl" },
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const tree = () => within(page.getByTestId("model-browser"));
  return {
    page,
    user,
    tree,
    shows: (name: string) =>
      waitFor(() => expect(canvasTexts(canvasElement)).toContain(name)),
    hides: (name: string) =>
      waitFor(() => expect(canvasTexts(canvasElement)).not.toContain(name)),
    undo: async () => {
      await user.click(canvasOf(canvasElement));
      await user.keyboard("{Control>}z{/Control}");
    },
  };
}

/** A component with a part: both keep their boxes in every view. */
export const Instance: Story = {
  args: { projectId: instances.id },
  loaders: [() => instances.seed()],
  play: async ({ canvasElement }) => {
    const { page, user, tree, shows, undo } = await open(canvasElement);
    await user.click(tree().getByRole("button", { name: "Expand all" }));
    await user.click(placeCheckbox(canvasElement, "p"));
    await user.click(placeCheckbox(canvasElement, "l"));
    await waitFor(async () =>
      expect(await instances.read("views/main.hcl")).toContain(
        'node "home/p/l"',
      ),
    );

    await user.click(tree().getByRole("button", { name: "p" }));
    const name = page.getByLabelText("Instance Name");
    await expect(name).toHaveValue("p");
    await user.clear(name);
    await user.type(name, "q");
    await user.tab();

    await expect(
      await tree().findByRole("button", { name: "q" }),
    ).toBeVisible();
    await shows("q");
    await shows("l");
    await waitFor(async () =>
      expect(await instances.read("views/main.hcl")).toContain(
        'node "home/q/l"',
      ),
    );
    await expect(await instances.read("views/main.hcl")).toMatch(
      /components\s+= \["q"\]/,
    );
    await waitFor(async () =>
      expect(await instances.read("views/other.hcl")).toContain(
        'node "home/q/l"',
      ),
    );
    const other = await instances.read("views/other.hcl");
    await expect(other).toContain('node "home/q"');
    await expect(other).toMatch(/x\s+= 220/);
    await expect(other).toMatch(/side\s+= "left"/);
    await expect(other).toMatch(/components\s+= \["q", "solo"\]/);
    await expect(other).not.toContain("home/p");

    await undo();
    await expect(
      await tree().findByRole("button", { name: "p" }),
    ).toBeVisible();
    await shows("l");
    await waitFor(async () =>
      expect(await instances.read("views/other.hcl")).toBe(INSTANCES_OTHER),
    );
    await waitFor(async () =>
      expect(await instances.read("views/main.hcl")).toMatch(
        /components\s+= \["p"\]/,
      ),
    );
  },
};

/** A connected port keeps its connection and its spot in another view; a
 * shown port stays shown; a taken name is refused. */
export const Port: Story = {
  args: { projectId: ports.id },
  loaders: [() => ports.seed()],
  play: async ({ canvasElement }) => {
    const { page, user, tree, shows, hides, undo } = await open(canvasElement);
    await user.click(placeCheckbox(canvasElement, "router"));
    await user.click(placeCheckbox(canvasElement, "thinkcentre"));
    await shows("link-thinkcentre");
    await user.click(tree().getByRole("button", { name: "Show port wifi" }));
    await shows("wifi");

    await user.click(tree().getByRole("button", { name: "router" }));
    const names = () => page.getAllByRole("textbox", { name: "Port name" });
    const link = () => names()[0] as HTMLInputElement;
    const wifi = () => names()[1] as HTMLInputElement;
    await expect(link()).toHaveValue("link-thinkcentre");

    await user.clear(link());
    await user.type(link(), "uplink{Enter}");
    await shows("uplink");
    await hides("link-thinkcentre");
    await waitFor(async () =>
      expect(await ports.read("main.hcl")).toContain(
        '"/homelab/router/uplink"',
      ),
    );
    await waitFor(async () =>
      expect(await ports.read("views/other.hcl")).toContain('port "uplink"'),
    );
    await expect(await ports.read("views/other.hcl")).not.toContain(
      "link-thinkcentre",
    );

    const before = await ports.read("main.hcl");
    await user.clear(wifi());
    await user.type(wifi(), "uplink{Enter}");
    await expect(await page.findByTestId("port-name-error")).toHaveTextContent(
      "A port named “uplink” already exists.",
    );
    await expect(await ports.read("main.hcl")).toBe(before);
    wifi().focus();
    await user.keyboard("{Escape}");
    await expect(wifi()).toHaveValue("wifi");
    await expect(page.queryByTestId("port-name-error")).toBeNull();

    await user.clear(wifi());
    await user.type(wifi(), "wlan{Enter}");
    await shows("wlan");
    await expect(
      tree().getByRole("button", { name: "Show port wlan" }),
    ).toHaveAttribute("aria-pressed", "true");

    await undo();
    await shows("wifi");
    await undo();
    await shows("link-thinkcentre");
    await waitFor(async () => expect(await ports.read("main.hcl")).toBe(PORTS));
    await waitFor(async () =>
      expect(await ports.read("views/other.hcl")).toBe(PORTS_OTHER),
    );
  },
};

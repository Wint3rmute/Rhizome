import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { projectParams } from "../../../../../../vfs/projectId";
import { storyProject } from "../../../../../../storyProject";
import { toastState } from "../../../../../../ToastState.svelte";
import EmbedPage from "./+page.svelte";

// The embed page: a box with a view of its own links to it, one without says
// so, and a connection between parts that aren't placed is drawn between the
// boxes that hold them.
const linked = storyProject("Embed links", {
  "main.hcl": `component "widget" {
  leaf = true
}

component "plain" {
  leaf = true
}

system "main" {
  instance "widget" { source = "widget" }
  instance "plain" { source = "plain" }
}
`,
  "views/main.hcl": `view "main" {
  system = "main"
  node "main/widget" {
    x = 100
    y = 100
    width = 160
    height = 100
  }
  node "main/plain" {
    x = 500
    y = 300
    width = 160
    height = 100
  }
}
`,
  "views/widget.hcl": `view "widget" {
  system = "main"
  node "main/widget" {
    x = 100
    y = 100
    width = 160
    height = 100
  }
}
`,
});

const projected = storyProject("Embed projected", {
  "main.hcl": `protocol "sig" {}

component "radio" {
  leaf = true
  port "link" {
    protocol = "sig"
    role     = "provider"
  }
}

component "station" {
  leaf = true
  port "link" {
    protocol = "sig"
    role     = "consumer"
  }
}

component "drone" {
  instance "radio" { source = "radio" }
}

system "mission" {
  instance "drone" { source = "drone" }
  instance "ground" { source = "station" }
  connection "drone-control" {
    from = "drone/radio/link"
    to   = "ground/link"
  }
}
`,
  "views/main.hcl": `view "main" {
  system = "mission"
  node "mission/drone" {
    x = 100
    y = 100
  }
  node "mission/ground" {
    x = 500
    y = 100
  }
}
`,
});

const goto = fn();

const meta = {
  title: "Pages/Embed",
  component: EmbedPage,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: { navigation: { goto } },
  },
  tags: ["no-vrt"],
} satisfies Meta<typeof EmbedPage>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each box's link names what it does; a box with a view opens that view,
 * one without stays and says so. */
export const LinkedViews: Story = {
  args: {
    params: { ...projectParams(linked.id), diagram: "main.hcl" },
    data: {
      projectId: linked.id,
      diagramParam: "main.hcl",
      serverReachable: true,
    },
  },
  loaders: [
    () => {
      goto.mockClear();
      return linked.seed();
    },
  ],
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    const user = userEvent.setup();
    const widget = await page.findByRole("link", {
      name: /widget, open detailed view/i,
    });
    const plain = page.getByRole("link", { name: /plain, no detailed view/i });
    await user.click(widget);
    await waitFor(() =>
      expect(String(goto.mock.lastCall?.[0])).toMatch(/\/embed\/widget\.hcl$/),
    );

    goto.mockClear();
    const since = Math.max(-1, ...toastState.toasts.map((toast) => toast.id));
    await user.click(plain);
    await waitFor(() =>
      expect(
        toastState.toasts.some(
          (toast) =>
            toast.id > since &&
            toast.message === "No detailed view for plain created",
        ),
      ).toBe(true),
    );
    await expect(goto).not.toHaveBeenCalled();
  },
};

/** A connection to a part inside a box is drawn to that box. */
export const ProjectedConnection: Story = {
  args: {
    params: { ...projectParams(projected.id), diagram: "main" },
    data: {
      projectId: projected.id,
      diagramParam: "main",
      serverReachable: true,
    },
  },
  loaders: [() => projected.seed()],
  play: async ({ canvasElement }) => {
    await waitFor(async () => {
      const edges = canvasElement.querySelectorAll(
        '[data-testid="diagram-edge"]',
      );
      await expect(edges).toHaveLength(1);
      await expect(edges[0]?.textContent).toContain("drone-control");
    });
  },
};

import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  buttonByLabel,
  canvasOf,
  centerOf,
  pinCanvasSize,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// Drawing a connection on the Modeling page: the drag, the New connection
// dialog it opens, and what lands in the model file.
const node = (path: string, x: number, y: number, w = 160, h = 100) =>
  `  node "${path}" {\n    x = ${String(x)}\n    y = ${String(y)}\n    width = ${String(w)}\n    height = ${String(h)}\n  }\n`;
const view = (system: string, nodes: string) =>
  `view "${system}" {\n  system = "${system}"\n${nodes}}\n`;

// `beta` already has a port `link-alpha`, and the system a connection
// `taken`, so both names are refused.
const siblings = storyProject("Draw connection", {
  "main.hcl": `protocol "spi" {
  roles = ["provider", "consumer"]
}

component "alpha" {
  leaf = true
  port "out" {}
}

component "beta" {
  leaf = true
  port "link-alpha" {}
}

system "demo" {
  instance "alpha" { source = "alpha" }
  instance "beta" { source = "beta" }

  connection "taken" {
    from = "alpha/out"
    to   = "beta/link-alpha"
  }
}
`,
  "views/demo.hcl": view(
    "demo",
    node("demo/alpha", 100, 300) + node("demo/beta", 600, 300),
  ),
});

// `svc` forwards its port `api` to the instance `proxy` inside it.
const delegation = storyProject("Draw delegation", {
  "main.hcl": `component "leaf" {
  leaf = true
  port "http" {
    protocol = "sig"
  }
}
component "svc" {
  port "api" { external = true }
  instance "proxy" { source = "leaf" }
}
component "user" {
  leaf = true
  port "out" { protocol = "sig" }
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
    node("app/user", 0, 300) +
      node("app/svc", 400, 200, 400, 320) +
      node("app/svc/proxy", 520, 320, 160, 100),
  ),
});

// `ovh`'s port `https` has a protocol, which moves inward to `Caddy`.
const conversion = storyProject("Draw delegation conversion", {
  "main.hcl": `protocol "https" { leaf = true }
component "caddy" { leaf = true }
component "ovh" {
  port "https" {
    protocol = "https"
    external = true
  }
  instance "Caddy" { source = "caddy" }
}
component "user" {
  leaf = true
  port "out" { protocol = "https" }
}
system "app" {
  instance "user" { source = "user" }
  instance "ovh" { source = "ovh" }
  connection "wan" {
    from = "user/out"
    to   = "ovh/https"
  }
}
`,
  "views/app.hcl": view(
    "app",
    node("app/user", 0, 300) +
      node("app/ovh", 400, 200, 400, 320) +
      node("app/ovh/Caddy", 520, 320, 160, 100),
  ),
});

const meta = {
  title: "Pages/Diagrams/Draw Connection",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: siblings.id },
  loaders: [() => siblings.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const canvas = canvasOf(canvasElement);
  const dialog = () => within(page.getByTestId("new-connection-modal"));
  const closed = () =>
    waitFor(() =>
      expect(page.queryByTestId("new-connection-modal")).toBeNull(),
    );
  // Drags with the left button from `from` to the middle of the box `to`.
  const drag = async (from: Element, to: string) => {
    const start = centerOf(rectOf(from));
    const end = centerOf(rectOf(placedNode(canvasElement, to)));
    await user.pointer([
      { target: from, coords: { clientX: start.x, clientY: start.y } },
      "[MouseLeft>]",
      {
        target: canvas,
        coords: { clientX: (start.x + end.x) / 2, clientY: end.y },
      },
      { target: canvas, coords: { clientX: end.x, clientY: end.y } },
      "[/MouseLeft]",
    ]);
    await waitFor(() =>
      expect(page.getByTestId("new-connection-name")).toHaveFocus(),
    );
  };
  const select = (label: string) =>
    user.click(buttonByLabel(canvasElement, label));
  // A side handle of the selected box: the first one is on its top side.
  const sideHandle = async () =>
    waitFor(
      () =>
        canvas.querySelector('[data-testid="diagram-side-handle"] circle') ??
        expectNever("no side handle"),
    );
  // The dot of the selected box's own port `label`.
  const portDot = (label: string) => {
    const port = [
      ...canvas.querySelectorAll('[data-testid="diagram-port"]'),
    ].find((dot) => dot.textContent.includes(label));
    return port?.querySelector("circle") ?? expectNever(`no port ${label}`);
  };
  const altDrag = async (from: Element, to: string) => {
    await user.keyboard("{Alt>}");
    await drag(from, to);
    await user.keyboard("{/Alt}");
  };
  return {
    page,
    user,
    canvas,
    dialog,
    closed,
    drag,
    select,
    sideHandle,
    portDot,
    altDrag,
  };
}

function expectNever(message: string): never {
  throw new Error(message);
}

// From a side handle to a sibling: names are checked, Escape creates nothing,
// Enter creates the connection and both ports, and one undo takes them back.
export const BetweenSiblings: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, dialog, closed, drag, select, sideHandle } =
      await open(canvasElement);
    const before = await siblings.read();
    const problem = () => dialog().getByTestId("new-connection-problem");
    const create = () => dialog().getByTestId("new-connection-create");

    await select("alpha");
    await drag(await sideHandle(), "beta");
    // The name of the port on `beta` steps around the one it already has.
    const toName = dialog().getByTestId("new-connection-to-name");
    await expect(toName).toHaveValue("link-alpha-2");
    await expect(create()).toBeEnabled();
    await user.clear(toName);
    await user.type(toName, "link-alpha");
    await expect(problem()).toHaveTextContent("already exists");
    await expect(create()).toBeDisabled();
    await user.clear(toName);
    await user.type(toName, "link-alpha-2");

    // So does a connection name the system already has.
    const name = dialog().getByTestId("new-connection-name");
    await user.clear(name);
    await user.type(name, "taken");
    await expect(problem()).toHaveTextContent("already exists");
    await expect(create()).toBeDisabled();

    await user.keyboard("{Escape}");
    await closed();
    await expect(await siblings.read()).toBe(before);

    await select("alpha");
    await drag(await sideHandle(), "beta");
    await expect(dialog().getByTestId("new-connection-name")).toHaveValue(
      "alpha-to-beta",
    );
    await user.keyboard("{Enter}");
    await closed();
    await siblings.saves(/connection "alpha-to-beta"/);
    await siblings.saves(/port "link-beta"/);
    await siblings.saves(/port "link-alpha-2"/);

    await user.click(page.getByTestId("diagram-canvas"));
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(async () => expect(await siblings.read()).toBe(before));
    await user.keyboard("{Control>}y{/Control}");
    await siblings.saves(/connection "alpha-to-beta"/);
    await siblings.saves(/port "link-beta"/);
  },
};

// From the parent's own port into a child: the dialog's delegation variant,
// written with `./`. Dropping a side handle of the parent on the child opens
// it too, and Escape closes it.
export const IntoAChild: Story = {
  args: { projectId: delegation.id },
  loaders: [() => delegation.seed()],
  play: async ({ canvasElement }) => {
    const {
      user,
      canvas,
      dialog,
      closed,
      drag,
      select,
      sideHandle,
      portDot,
      altDrag,
    } = await open(canvasElement);
    const inward = async () => {
      await expect(
        dialog().getByTestId("new-connection-delegation"),
      ).toHaveTextContent(/delegates inward/i);
      // The outer end inherits its type: it has no role of its own.
      await expect(
        dialog().queryByTestId("new-connection-from-role"),
      ).toBeNull();
      await expect(
        dialog().getByTestId("new-connection-to-role"),
      ).toBeInTheDocument();
    };

    await select("svc");
    await altDrag(portDot("api"), "proxy");
    await inward();
    await expect(
      dialog().getByTestId("new-connection-existing-port"),
    ).toHaveTextContent("api");
    await user.keyboard("{Enter}");
    await closed();
    await delegation.saves(/"\.\/api"/);
    // Untyped, the delegation has no arrowhead; the outside link keeps its.
    await waitFor(() =>
      expect(
        canvas.querySelectorAll('[data-testid="diagram-edge"]'),
      ).toHaveLength(2),
    );
    await expect(
      canvas.querySelectorAll('[data-testid="diagram-edge"] polygon'),
    ).toHaveLength(1);

    await select("svc");
    await drag(await sideHandle(), "proxy");
    await inward();
    await user.keyboard("{Escape}");
    await closed();
  },
};

// The parent's port has a protocol: creating the delegation moves it inward.
export const MovesTheTypeInward: Story = {
  args: { projectId: conversion.id },
  loaders: [() => conversion.seed()],
  play: async ({ canvasElement }) => {
    const { user, dialog, closed, select, portDot, altDrag } =
      await open(canvasElement);
    await select("ovh");
    await altDrag(portDot("https"), "Caddy");
    await expect(
      dialog().getByTestId("new-connection-delegation"),
    ).toHaveTextContent(/moves.*https.*inward/i);
    const create = dialog().getByTestId("new-connection-create");
    await expect(create).toBeEnabled();
    await user.click(create);
    await closed();
    await conversion.saves(/"\.\/https"/);
  },
};

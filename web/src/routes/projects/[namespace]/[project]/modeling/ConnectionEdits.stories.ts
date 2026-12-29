import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import { toastState } from "../../../../../ToastState.svelte";
import { hitTarget, pinCanvasSize, placeCheckbox } from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// What the Modeling page saves when a connection is edited, deleted or hidden.
// Both systems have a connection `link`: the open view's is the one that
// changes.
const system = (name: string, port: string) => `
system "${name}" {
  instance "${name}-1" { source = "box" }
  instance "${name}-2" { source = "box" }

  connection "link" {
    full_name = "Link of ${name}"
    from      = "${name}-1/${port}"
    to        = "${name}-2/${port}"
  }
}
`;
const node = (name: string, x: number) =>
  `node "beta/${name}" {\n x = ${String(x)}\n y = 300\n width = 160\n height = 100\n}\n`;
const project = storyProject("Connection edits", {
  "main.hcl": `component "box" {
  leaf = true
  port "p" {}
  port "q" {}
}
${system("alpha", "p")}${system("beta", "q")}`,
  "views/beta.hcl": `view "beta" {
  system = "beta"
  ${node("beta-1", 100)}${node("beta-2", 500)}}
`,
});

const meta = {
  title: "Pages/Diagrams/Connection Edits",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  const canvas = await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  return {
    canvas,
    page,
    user,
    edges: () => canvas.querySelectorAll('[data-testid="diagram-edge"]').length,
    row: () =>
      page.getByRole<HTMLInputElement>("checkbox", {
        name: "Show connection link",
      }),
    inspector: () => within(page.getByTestId("connection-inspector")),
    fill: async (input: HTMLElement, text: string) => {
      await user.clear(input);
      await user.type(input, `${text}{Enter}`);
    },
    undo: async () => {
      await user.click(canvas);
      await user.keyboard("{Control>}z{/Control}");
    },
  };
}

export const Edits: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, inspector, fill, undo } = await open(canvasElement);
    await user.click(
      hitTarget(await page.findByTestId("diagram-connection-label")),
    );
    const end = (side: "from" | "to") =>
      within(inspector().getByTestId(`connection-${side}`));

    await expect(inspector().getByLabelText("Full name")).toHaveValue(
      "Link of beta",
    );
    await fill(inspector().getByLabelText("Full name"), "New full name");
    await user.tab();
    await project.saves(/link" \{\s+full_name\s+= "New full name"/);
    await expect(await project.read("views/beta.hcl")).not.toContain("New");

    await fill(inspector().getByLabelText("Connection name"), "beta-link");
    await project.saves(/"beta-link" \{\s+full_name\s+= "New full name"/);
    await expect(await project.read()).toMatch(
      /"link" \{\s+full_name\s+= "Link of alpha"/,
    );

    await user.click(end("to").getByText("Edit port properties"));
    await user.selectOptions(end("to").getByLabelText("Role"), "consumer");
    await project.saves(/port "q" \{\s*role\s*= "consumer"/);
    await fill(end("to").getByLabelText("Port name"), "input");
    await project.saves(/to\s+= "\/beta\/beta-2\/input"/);

    const before = await project.read();
    await user.click(inspector().getByRole("button", { name: /Reverse/ }));
    await project.saves(/from\s+= "\/beta\/beta-2\/input"/);
    await project.saves(/to\s+= "\/beta\/beta-1\/input"/);
    await expect(
      end("from").getByTestId("connection-from-component"),
    ).toHaveTextContent("beta-2");
    await undo();
    await waitFor(async () => expect(await project.read()).toBe(before));
  },
};

export const Deletes: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, undo } = await open(canvasElement);
    const before = await project.read();
    // The row's bin asks first, and names the open view's connection.
    const ask = async () => {
      await user.click(
        page.getByRole("button", { name: "Delete connection link" }),
      );
      const dialog = within(await page.findByRole("dialog"));
      await expect(
        dialog.getByTestId("delete-connection-label"),
      ).toHaveTextContent("link");
      await expect(
        dialog.getByTestId("delete-connection-endpoints"),
      ).toHaveTextContent(/From beta-1 q → To beta-2 q/);
      return dialog;
    };
    const closed = () => expect(page.queryByRole("dialog")).toBeNull();

    await user.click((await ask()).getByRole("button", { name: "Cancel" }));
    await closed();
    await ask();
    await user.keyboard("{Escape}");
    await closed();
    await expect(await project.read()).toBe(before);

    // The Delete key confirms. The ports stay.
    await ask();
    await user.keyboard("{Delete}");
    await project.saves(/^(?!.*Link of beta).*port "q".*Link of alpha/s);
    await closed();
    await undo();
    await project.saves(/Link of beta/);
    await expect(await project.read()).toBe(before);

    // Enter does too. With the ports, it is still one undo step.
    await user.click((await ask()).getByRole("checkbox", { name: /Also/ }));
    await user.keyboard("{Enter}");
    await project.saves(/^(?!.*(Link of beta|port "q")).*Link of alpha/s);
    await expect(toastState.toasts.at(-1)?.message).toBe(
      "connection `link` removed!",
    );
    await undo();
    await project.saves(/Link of beta/);
    await expect(await project.read()).toBe(before);
  },
};

export const Hides: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, edges, row, undo } = await open(canvasElement);
    const before = await project.read();
    const hidden = async () => {
      await waitFor(async () => expect(row()).not.toBeChecked());
      await expect(edges()).toBe(0);
    };
    const shown = async () => {
      await waitFor(async () => expect(row()).toBeChecked());
      await expect(edges()).toBe(1);
    };

    // The checkbox of its row hides it in this view, and the view only.
    await user.click(row());
    await hidden();
    await expect(page.getByTestId("activity-hint")).toHaveTextContent(
      "Connection link hidden",
    );
    await project.saves(/"link" \{\s+hidden\s*= true/, "views/beta.hcl");
    await undo();
    await shown();
    await user.keyboard("{Control>}y{/Control}");
    await hidden();

    // It stays hidden while one of its ends is not in the view.
    await user.click(placeCheckbox(canvasElement, "beta-2"));
    await expect(row()).not.toBeChecked();
    await user.click(placeCheckbox(canvasElement, "beta-2"));
    await hidden();
    await user.click(row());
    await shown();
    await waitFor(async () =>
      expect(await project.read("views/beta.hcl")).not.toMatch(
        /hidden\s*= true/,
      ),
    );

    // So does Delete on a selected connection.
    await user.click(page.getByTestId("diagram-connection-label"));
    await user.keyboard("{Delete}");
    await hidden();
    await expect(await project.read()).toBe(before);
    await undo();
    await shown();
  },
};

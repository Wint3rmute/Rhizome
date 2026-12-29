import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { dialogState } from "../../../../../DialogState.svelte";
import { storyProject } from "../../../../../storyProject";
import { toastState } from "../../../../../ToastState.svelte";
import { pinCanvasSize } from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// The bin of a component in the tree removes its instance from the model,
// after asking. The question is answered here as the app's dialog would,
// whose own stories show it.
//
// `trash-d` and `trash-e` are linked. A connection reaches into `f`'s
// instance `mcu`, which therefore can't go.
const project = storyProject("Delete from the tree", {
  "main.hcl": `component "box" {
  leaf = true
  port "p" {}
}

component "cpu" {
  leaf = true
  port "p" {
    role = "provider"
  }
}

component "fc" {
  instance "mcu" { source = "cpu" }

  port "q" {
    role = "provider"
  }
}

system "demo" {
  instance "trash-a" { source = "box" }
  instance "trash-d" { source = "box" }
  instance "trash-e" { source = "box" }
  instance "f" { source = "fc" }

  connection "link-de" {
    from = "trash-d/p"
    to   = "trash-e/p"
  }

  connection "link" {
    from = "/demo/f/mcu/p"
    to   = "/demo/f/q"
  }
}
`,
});

const meta = {
  title: "Pages/Diagrams/Delete From Tree",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Deletes: Story = {
  play: async ({ canvasElement }) => {
    await pinCanvasSize(canvasElement);
    const page = within(canvasElement);
    const user = userEvent.setup();
    const tree = within(page.getByTestId("model-browser"));
    const bin = (name: string) =>
      tree.getByRole("button", { name: `Delete component ${name}` });
    const asks = async () => {
      await waitFor(() => expect(dialogState.current?.kind).toBe("confirm"));
    };
    const model = () => project.read();
    // Refusals shown since the story began.
    const since = Math.max(-1, ...toastState.toasts.map((toast) => toast.id));
    const refused = () =>
      toastState.toasts.some(
        (toast) =>
          toast.id > since && toast.message.startsWith("Change refused"),
      );

    // Cancelled, nothing goes.
    await user.click(bin("trash-a"));
    await asks();
    dialogState.answer(false);
    await expect(tree.getByRole("button", { name: "trash-a" })).toBeVisible();
    await expect(await model()).toContain('instance "trash-a"');
    // Confirmed, the instance leaves the model and the tree.
    await user.click(bin("trash-a"));
    await asks();
    dialogState.answer(true);
    await waitFor(() =>
      expect(tree.queryByRole("button", { name: "trash-a" })).toBeNull(),
    );
    await waitFor(async () =>
      expect(await model()).not.toContain('instance "trash-a"'),
    );

    // A linked component goes with its connection, in the same write.
    await user.click(bin("trash-d"));
    await asks();
    dialogState.answer(true);
    await waitFor(async () => {
      const text = await model();
      await expect([
        text.includes('instance "trash-d"'),
        text.includes('connection "link-de"'),
      ]).toEqual([false, false]);
    });
    await expect(
      toastState.toasts.some((toast) =>
        toast.message.startsWith("Change refused"),
      ),
    ).toBe(false);

    // One that would leave a connection dangling is refused before asking.
    await user.click(tree.getByRole("button", { name: "Expand all" }));
    await user.click(bin("mcu"));
    await waitFor(() => expect(refused()).toBe(true));
    await expect(dialogState.current).toBeNull();
    await expect(await model()).toContain('instance "mcu"');
  },
};

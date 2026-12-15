import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, waitFor, within } from "storybook/test";
import DialogHost from "./DialogHost.svelte";
import { dialogState } from "../DialogState.svelte";

const meta = {
  title: "Components/DialogHost",
  component: DialogHost,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof DialogHost>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The New project dialog in database mode: a name and the namespace picker
 * with the account's own username and the groups it owns.
 */
export const NewProjectWithNamespace: Story = {
  play: async ({ canvasElement }) => {
    void dialogState.promptChoice({
      title: "New project",
      label: "Project name",
      initial: "Untitled project",
      choiceLabel: "Namespace",
      choices: [
        { value: "ada", label: "@ada (your namespace)" },
        { value: "drone-team", label: "@drone-team (Drone team)" },
      ],
      confirmLabel: "Create project",
    });
    const canvas = within(canvasElement);
    const dialog = await canvas.findByTestId("app-dialog");
    // daisyUI fades the modal in (opacity transition), so wait for it.
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(canvas.getByTestId("app-dialog-input")).toHaveValue(
      "Untitled project",
    );
    await expect(canvas.getByLabelText("Namespace")).toHaveValue("ada");
    await expect(
      canvas.getByRole("button", { name: "Create project" }),
    ).toBeVisible();
  },
};

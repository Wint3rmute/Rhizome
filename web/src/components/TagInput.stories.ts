import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, fn, userEvent, within } from "storybook/test";
import TagInput from "./TagInput.svelte";

const meta = {
  title: "Components/TagInput",
  component: TagInput,
  args: {
    id: "story-tag-input",
    tags: ["compute"],
    knownTags: ["compute", "drone", "electronics", "hardware"],
    onchange: fn(),
  },
  globals: {
    viewport: { value: "phone" },
  },
} satisfies Meta<typeof TagInput>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Focusing the field lists the model's other tags in the app's menu style. */
export const SuggestionsOpen: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("combobox"));
    await userEvent.keyboard("{ArrowDown}");
    await expect(canvas.getByRole("listbox")).toBeVisible();
  },
};

/** Clicking a suggestion adds it as a chip without Space or Enter. */
export const PickSuggestion: Story = {
  tags: ["no-vrt"],
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("combobox");
    await userEvent.type(input, "ha");
    await expect(canvas.getAllByRole("option")).toHaveLength(1);
    await userEvent.click(canvas.getByRole("option", { name: "hardware" }));
    await expect(args.onchange).toHaveBeenLastCalledWith([
      "compute",
      "hardware",
    ]);
    await expect(input).toHaveValue("");
  },
};

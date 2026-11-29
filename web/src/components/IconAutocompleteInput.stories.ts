import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import IconAutocompleteInput from "./IconAutocompleteInput.svelte";

const meta = {
  title: "Components/IconAutocompleteInput",
  component: IconAutocompleteInput,
  args: {
    value: "microchip",
    label: "Component Icon",
    placeholder: "e.g. microchip, server, database",
  },
} satisfies Meta<typeof IconAutocompleteInput>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    value: "microchip",
  },
};

export const Empty: Story = {
  tags: ["no-vrt"],
  args: {
    value: "",
  },
};

/** A name Lucide doesn't know (e.g. an unmigrated Font Awesome name): the
 * field is marked and the preview shows the `package` placeholder the
 * diagram draws. */
export const UnknownName: Story = {
  args: {
    value: "microchip-board",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("combobox");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(canvas.getByTestId("icon-unknown-hint")).toHaveTextContent(
      "Unknown Lucide icon",
    );
    await expect(
      canvas
        .getByTestId("icon-placeholder-box")
        .querySelector("svg")
        ?.getAttribute("data-icon"),
    ).toBe("package");
  },
};

/** A known name is not marked. */
export const KnownName: Story = {
  tags: ["no-vrt"],
  args: {
    value: "satellite-dish",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("combobox")).not.toHaveAttribute(
      "aria-invalid",
    );
    await expect(canvas.queryByTestId("icon-unknown-hint")).toBeNull();
  },
};

import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, waitFor, within } from "storybook/test";
import BookExamplePage from "./+page.svelte";

// The book's embed of a worked example: `?open=` lands on that file's code.
const meta = {
  title: "Pages/Book Example",
  component: BookExamplePage,
  parameters: {
    layout: "fullscreen",
    sveltekit_experimental: {
      state: {
        page: {
          url: new URL(
            "http://localhost/book-example?example=drone&open=main.hcl",
          ),
        },
      },
    },
  },
  tags: ["no-vrt"],
} satisfies Meta<typeof BookExamplePage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OpensAFile: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelector("pre")).toHaveTextContent(
        'component "flight-controller"',
      ),
    );
    await expect(
      canvas.getByRole("button", { name: "Diagram view unavailable" }),
    ).toBeDisabled();
  },
};

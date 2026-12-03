import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, within } from "storybook/test";
import { type ToastLevel, ToastState } from "../ToastState.svelte";
import ToastContainer from "./ToastContainer.svelte";

const STORY_TIMEOUT_MS = 3_600_000;

// The design system's Toast shows at most three at once, so the levels are
// split across the two stories: info, warning and error here, success (with
// inline Markdown) below. Together they cover all four level marks.
function stateWithLevels(): ToastState {
  const state = new ToastState();
  const levels: [string, ToastLevel][] = [
    ["Diagram view loaded", "info"],
    ["No detailed view for engine created", "warning"],
    ["Could not save project", "error"],
  ];
  for (const [message, level] of levels) {
    state.show(message, level, STORY_TIMEOUT_MS);
  }
  return state;
}

function stateWithMarkdown(): ToastState {
  const state = new ToastState();
  state.show("connection `link` removed!", "success", STORY_TIMEOUT_MS);
  return state;
}

const meta = {
  title: "Components/ToastContainer",
  component: ToastContainer,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof ToastContainer>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Levels: Story = {
  tags: ["vrt-netrunner"],
  args: {
    state: stateWithLevels(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toasts = await canvas.findAllByRole("alert");
    await expect(toasts.map((t) => t.dataset.level)).toEqual([
      "info",
      "warning",
      "error",
    ]);
    // Toasts float at the top right, below the navbar — not the bottom right.
    const container = canvasElement.querySelector('[aria-live="polite"]');
    if (!container) throw new Error("toast container should be rendered");
    await expect(container).toHaveClass("right-4");
    await expect(container).toHaveClass("top-12");
    await expect(container).not.toHaveClass("left-4");
    await expect(container).not.toHaveClass("bottom-12");
  },
};

// Toast messages carry inline Markdown (connection and protocol labels are
// wrapped in backticks), so the toast renders them as code, not plain text.
export const MarkdownMessage: Story = {
  args: {
    state: stateWithMarkdown(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toast = await canvas.findByRole("alert");
    await expect(toast).toHaveTextContent("connection link removed!");
    await expect(toast.dataset.level).toBe("success");
    // The label renders as inline code, not literal backticks.
    await expect(toast.querySelector("code")?.textContent).toBe("link");
    await expect(toast.textContent).not.toContain("`");
  },
};

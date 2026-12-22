import type { Meta, StoryObj } from "@storybook/svelte";
import AnnotationInspector from "./AnnotationInspector.svelte";
import { loadRichEditor } from "../../../../../components/editor/loadRichEditor";
import { expect, within } from "storybook/test";

const meta = {
  title: "Diagrams/AnnotationInspector",
  component: AnnotationInspector,
  args: {
    annotation: {
      text: "Carries **raw** events",
      x: 120,
      y: 80,
      scale: 1,
    },
    ontexteditstart: () => {},
    ontextcommitted: () => {},
    onscaleeditstart: () => {},
    onscalechange: () => {},
    onscalecommitted: () => {},
  },
  beforeEach: loadRichEditor,
} satisfies Meta<typeof AnnotationInspector>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {},
  globals: {
    viewport: { value: "phone" },
  },
};

export const ScaledMarkdown: Story = {
  tags: ["no-vrt"],
  args: {
    annotation: {
      text: "# Ingest path\n\n- fast\n- slow",
      x: 40,
      y: 200,
      scale: 2,
    },
  },
  globals: {
    viewport: { value: "phone" },
  },
};

/**
 * Locked by someone else: the text and scale stay readable, but neither
 * the text box nor the number input accepts edits.
 */
export const Readonly: Story = {
  tags: ["no-vrt"],
  args: {
    readonly: true,
  },
  globals: {
    viewport: { value: "phone" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const text = canvas.getByRole("textbox", { name: "Note text" });
    await expect(text).toHaveTextContent("Carries raw events");
    await expect(text).toHaveAttribute("contenteditable", "false");
    await expect(canvas.getByTestId("annotation-scale-input")).toBeDisabled();
  },
};

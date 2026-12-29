import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { storyProject } from "../../../../../storyProject";
import {
  canvasOf,
  pinCanvasSize,
  placedNode,
  rectOf,
} from "./diagramStoryCanvas";
import ModelingPage from "./ModelingPage.svelte";

// What the node inspector of the Modeling page writes, and where: color,
// border, font and tags to the model, alignment and size to the view.
const project = storyProject("Inspector edits", {
  "main.hcl": `component "sensor" {
  leaf = true
  tags = ["power"]
}

component "antenna" {
  leaf = true
  tags = ["radio", "power"]
}

system "rig" {
  instance "probe" { source = "sensor" }
}
`,
  "views/rig.hcl": `view "rig" {
  system = "rig"
  node "rig/probe" {
    x = 300
    y = 200
    width = 160
    height = 100
  }
}
`,
});

const meta = {
  title: "Pages/Diagrams/Inspector Edits",
  component: ModelingPage,
  parameters: { layout: "fullscreen" },
  tags: ["no-vrt"],
  args: { projectId: project.id },
  loaders: [() => project.seed()],
} satisfies Meta<typeof ModelingPage>;

export default meta;
type Story = StoryObj<typeof meta>;

async function open(canvasElement: HTMLElement) {
  await pinCanvasSize(canvasElement);
  const page = within(canvasElement);
  const user = userEvent.setup();
  const canvas = canvasOf(canvasElement);
  const drawn = (selector: string) => canvas.querySelector(selector) !== null;
  // Clicks what lies at a spot of the page, as a real pointer would.
  const clickAt = async (
    clientX: number,
    clientY: number,
    keys = "[MouseLeft]",
  ) => {
    const target = document.elementFromPoint(clientX, clientY);
    if (!target) throw new Error("nothing at that spot");
    await user.pointer([{ target, coords: { clientX, clientY } }, keys]);
  };
  // The component block of `sensor`, which `probe` is made from.
  const sensor = async () => {
    const text = await project.read();
    const start = text.indexOf('component "sensor"');
    return text.slice(start, text.indexOf("\n}", start));
  };
  return {
    page,
    user,
    canvas,
    drawn,
    clickAt,
    sensor,
    /** Selects `probe` with a click, which also gives the canvas the keys. */
    select: async () => {
      await user.click(placedNode(canvasElement, "probe"));
      await waitFor(() =>
        expect(page.getByTestId("node-inspector")).toBeInTheDocument(),
      );
    },
    /** A click on an empty spot: the selection's own stroke goes. */
    deselect: async () => {
      const { x, y, width, height } = rectOf(canvas);
      await clickAt(x + width / 2, y + height - 40);
      await waitFor(() =>
        expect(page.queryByTestId("node-inspector")).toBeNull(),
      );
    },
    view: () => project.read("views/rig.hcl"),
  };
}

const AMBER = 'rect[stroke="var(--amber)"]';
const DEFAULT = 'rect[stroke="var(--line-strong)"]';
const DASHED = 'rect[stroke-dasharray="6 4"]';
const BOLD = 'text[font-weight="bold"]';

/** Color, border and font go to the model, and Default, Solid and Unstyled
 * take them off again. The key C steps through the colors. */
export const Style: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, drawn, sensor, select, deselect, view } =
      await open(canvasElement);
    const pick = async (id: string, value: string) => {
      const select = canvasElement.querySelector<HTMLSelectElement>(`#${id}`);
      if (!select) throw new Error(`no field ${id}`);
      await user.selectOptions(select, value);
    };
    await expect(drawn(AMBER)).toBe(false);
    await select();
    await pick("comp-color-input", "amber");
    await deselect();
    await waitFor(() => expect(drawn(AMBER)).toBe(true));
    await waitFor(async () =>
      expect(await sensor()).toMatch(/color\s+= "amber"/),
    );

    // Alignment goes to the view, and each file has only its own half.
    await select();
    await user.click(page.getByRole("button", { name: "Top-left" }));
    await project.saves(/text_align = "top-left"/, "views/rig.hcl");
    await expect(await view()).not.toMatch(/color\s+=/);
    await expect(await project.read()).not.toContain("text_align");

    await pick("comp-color-input", "default");
    await deselect();
    await waitFor(() => expect(drawn(AMBER)).toBe(false));
    await expect(drawn(DEFAULT)).toBe(true);
    await waitFor(async () => expect(await sensor()).not.toContain("color"));

    await select();
    await pick("comp-border-input", "dashed");
    await waitFor(() => expect(drawn(DASHED)).toBe(true));
    await pick("comp-border-input", "solid");
    await waitFor(() => expect(drawn(DASHED)).toBe(false));
    await pick("comp-font-input", "bold");
    await waitFor(() => expect(drawn(BOLD)).toBe(true));
    await pick("comp-font-input", "unstyled");
    await waitFor(() => expect(drawn(BOLD)).toBe(false));

    // Amber, red, violet, magenta and back to the default.
    await pick("comp-color-input", "amber");
    await select();
    for (let i = 0; i < 4; i++) await user.keyboard("c");
    await deselect();
    await waitFor(() => expect(drawn(AMBER)).toBe(false));
    await expect(drawn(DEFAULT)).toBe(true);
  },
};

/** The size of the name goes to the view only; Medium is no size at all. The
 * key S steps through the sizes. */
export const FontSize: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, canvas, select, view } = await open(canvasElement);
    await select();
    await expect(page.getByTestId("view-attributes")).toHaveTextContent(
      "Font size",
    );
    const sizes = within(page.getByTestId("font-size"));
    const pressed = (name: string) =>
      waitFor(() =>
        expect(sizes.getByRole("button", { name })).toHaveAttribute(
          "aria-pressed",
          "true",
        ),
      );
    const label = () =>
      [...canvas.querySelectorAll("text")].find(
        (text) => text.textContent.trim() === "probe",
      );
    await pressed("Medium");
    await user.click(sizes.getByRole("button", { name: "XL" }));
    await pressed("XL");
    await waitFor(() => expect(label()).toHaveAttribute("font-size", "32.5"));
    await project.saves(/font_size\s+= "xl"/, "views/rig.hcl");
    await expect(await project.read()).not.toContain("font_size");
    await user.click(sizes.getByRole("button", { name: "Medium" }));
    await waitFor(() => expect(label()).toHaveAttribute("font-size", "13"));
    await waitFor(async () => expect(await view()).not.toContain("font_size"));

    await select();
    for (const next of ["Large", "XL", "Small", "Medium"]) {
      await user.keyboard("s");
      await pressed(next);
    }
  },
};

/** Tags are chips: Space or a comma adds one, its button removes it, and a
 * suggestion from the rest of the model is added by a click or by Enter. */
export const Tags: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, select, sensor } = await open(canvasElement);
    await select();
    const input =
      canvasElement.querySelector<HTMLInputElement>("#comp-tags-input");
    if (!input) throw new Error("no tags field");
    const field = within(
      page.getAllByTestId("tag-input").find((f) => f.contains(input)) ?? input,
    );
    const chips = () =>
      field.getAllByTestId("tag-chip").map((chip) => chip.textContent.trim());
    const saved = (tags: string) =>
      waitFor(async () =>
        expect(await sensor()).toMatch(
          new RegExp(`tags\\s*=\\s*\\[${tags}\\]`),
        ),
      );
    await expect(chips()).toEqual(["power"]);

    await user.type(input, "video ");
    await user.type(input, "motor,");
    await expect(input).toHaveValue("");
    await expect(chips()).toEqual(["power", "video", "motor"]);
    await saved('"power", "video", "motor"');

    await user.click(field.getByRole("button", { name: "Remove tag power" }));
    await waitFor(() => expect(chips()).toEqual(["video", "motor"]));
    await saved('"video", "motor"');

    await user.type(input, "ra");
    await user.click(await field.findByRole("option", { name: "radio" }));
    await expect(chips()).toEqual(["video", "motor", "radio"]);
    await expect(input).toHaveValue("");
    await expect(input).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    await expect(field.getByRole("option", { name: "power" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{Enter}");
    await expect(chips()).toEqual(["video", "motor", "radio", "power"]);
    await saved('"video", "motor", "radio", "power"');
  },
};

const ADVANCED = [
  'full_name = "Inertial sensor"',
  'icon        = "badge-minus"',
  'color       = "teal"',
  'border      = "dashed"',
  'font        = "bold"',
];

/** What is set under Advanced in the new component dialog is created with
 * it, and the dialog starts afresh the next time. */
export const CreateWithAdvanced: Story = {
  play: async ({ canvasElement }) => {
    const { page, user, canvas, drawn, clickAt } = await open(canvasElement);
    const { x, y, width, height } = rectOf(canvas);
    const doubleClick = (fx: number) =>
      clickAt(x + width * fx, y + height * 0.7, "[MouseLeft][MouseLeft]");
    await doubleClick(0.25);
    const modal = within(await page.findByTestId("create-component-modal"));
    const field = (id: string) => {
      const element = page
        .getByTestId("create-component-modal")
        .querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`);
      if (!element) throw new Error(`no field ${id}`);
      return element;
    };
    await user.type(field("new-comp-name"), "e2e-sensor");
    const advanced = modal.getByRole("button", { name: /Advanced/ });
    await expect(advanced).toHaveAttribute("aria-expanded", "false");
    await user.click(advanced);
    await user.type(field("comp-fullname-input"), "Inertial sensor");
    await user.type(field("comp-icon-input"), "badge-minus");
    await user.selectOptions(field("comp-color-input"), "teal");
    await user.selectOptions(field("comp-border-input"), "dashed");
    await user.selectOptions(field("comp-font-input"), "bold");
    // Folded away again, what was set stays.
    await user.click(advanced);
    await user.click(modal.getByRole("button", { name: "Create definition" }));
    await waitFor(() =>
      expect(page.queryByTestId("create-component-modal")).toBeNull(),
    );
    await waitFor(async () => {
      const text = await project.read();
      const block = text.slice(
        text.indexOf('component "e2e-sensor" {'),
        text.indexOf("\n}", text.indexOf('component "e2e-sensor" {')),
      );
      await expect(ADVANCED.filter((a) => !block.includes(a))).toEqual([]);
    });
    await waitFor(() => expect(drawn('rect[stroke="var(--teal)"]')).toBe(true));
    await expect(drawn(DASHED)).toBe(true);
    await expect(drawn(BOLD)).toBe(true);

    await doubleClick(0.75);
    const again = within(await page.findByTestId("create-component-modal"));
    const folded = again.getByRole("button", { name: /Advanced/ });
    await expect(folded).toHaveAttribute("aria-expanded", "false");
    await user.click(folded);
    await expect(field("comp-icon-input")).toHaveValue("");
    await expect(field("comp-color-input")).toHaveValue("default");
  },
};

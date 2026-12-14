import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import SetupPage from "./SetupPage.svelte";
import { AccountClient } from "../../account/account";
import { makeFakeAccountServer } from "../../testing/fakeAccountServer";

// `/setup#<token>`: the one-time link a new instance prints to its log
// creates the first admin. Over a fake server whose setup token is "setup".
function client(): AccountClient {
  return new AccountClient({
    fetch: makeFakeAccountServer({ setupToken: "setup" }).fetch,
  });
}

const meta = {
  title: "Components/Account/SetupPage",
  component: SetupPage,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof SetupPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The form behind a setup link. */
export const CreateTheAdmin: Story = {
  args: {
    token: "setup",
    client: client(),
  },
};

/** A used or wrong link is refused, with the server's reason. */
export const UsedLink: Story = {
  tags: ["no-vrt"],
  args: {
    token: "already-used",
    client: client(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(canvas.getByLabelText(/^Username/), "ada");
    await userEvent.type(canvas.getByLabelText("Display name"), "Ada");
    await userEvent.click(
      canvas.getByRole("button", { name: "Create the admin account" }),
    );
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "the setup link is not valid",
    );
  },
};

/** Without a token the page explains where the link comes from. */
export const NoLink: Story = {
  tags: ["no-vrt"],
  args: {
    token: "",
    client: client(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/one-time setup link/)).toBeInTheDocument();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

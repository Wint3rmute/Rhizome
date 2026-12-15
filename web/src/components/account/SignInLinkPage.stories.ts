import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import SignInLinkPage from "./SignInLinkPage.svelte";
import { AccountClient } from "../../account/account";
import {
  fakeAccount,
  makeFakeAccountServer,
} from "../../testing/fakeAccountServer";

// `/sign-in#<token>`: a one-time sign-in link from `rhizome users
// sign-in-link`. Over a fake server holding one link, "link", for Ada.
function client(): AccountClient {
  const ada = fakeAccount("ada", { displayName: "Ada Lovelace" });
  const server = makeFakeAccountServer({ users: [ada] });
  server.links.set("link", "ada");
  return new AccountClient({ fetch: server.fetch });
}

const meta = {
  title: "Components/Account/SignInLinkPage",
  component: SignInLinkPage,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof SignInLinkPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Signing in shows who this browser is now. */
export const SignIn: Story = {
  args: {
    token: "link",
    client: client(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("@ada")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Sign in" }));
    await expect(await canvas.findByText(/Signed in as/)).toBeInTheDocument();
    await expect(
      canvas.getByRole("link", { name: "Go to the projects" }),
    ).toBeInTheDocument();
  },
};

/** A link works once. */
export const UsedLink: Story = {
  tags: ["no-vrt"],
  args: {
    token: "used",
    client: client(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "the sign-in link is not valid",
    );
  },
};

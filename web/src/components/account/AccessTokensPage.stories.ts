import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, within } from "storybook/test";
import AccessTokensPage from "./AccessTokensPage.svelte";
import { AccountClient, type AccessToken } from "../../account/account";
import {
  FAKE_NOW,
  fakeAccount,
  makeFakeAccountServer,
} from "../../testing/fakeAccountServer";

// `/settings/tokens` over a fake database-mode server. The page takes its
// client and first tokens as props, so the stories need no real server and
// render the same every run (fixed stamps, UTC in VRT).
const ada = fakeAccount("ada", { displayName: "Ada" });

const laptop: AccessToken = {
  id: 1,
  name: "Claude Code on my laptop",
  scope: "write",
  createdAt: "2026-11-02T08:00:00.000Z",
  lastUsedAt: FAKE_NOW,
  expiresAt: "2027-01-31T08:00:00.000Z",
};

const dashboard: AccessToken = {
  id: 2,
  name: "Status dashboard",
  scope: "read",
  createdAt: "2026-10-15T12:00:00.000Z",
  lastUsedAt: null,
  expiresAt: null,
};

function clientFor(tokens: AccessToken[]): AccountClient {
  const server = makeFakeAccountServer({ me: ada, tokens: { ada: tokens } });
  return new AccountClient({ fetch: server.fetch });
}

const meta = {
  title: "Components/Account/AccessTokensPage",
  component: AccessTokensPage,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof AccessTokensPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Right after creating a token: its secret is on show, once, above the list
 * of every token with its scope, last use and expiry.
 */
export const JustCreated: Story = {
  args: {
    accounts: true,
    client: clientFor([laptop, dashboard]),
    tokens: [laptop, dashboard],
    created: {
      token: "rhz_pat_3k9VqL2xW8nYc4TfR7pD1sMhB6",
      accessToken: laptop,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("new-token")).toHaveTextContent(
      "Copy it now",
    );
    const list = within(canvas.getByTestId("token-list"));
    await expect(list.getByText("read and write")).toBeInTheDocument();
    await expect(list.getByText("read only")).toBeInTheDocument();
    await expect(list.getByText(/Last used never/)).toBeInTheDocument();
  },
};

/** Creating a token shows its secret and adds it to the list. */
export const CreateToken: Story = {
  // Ends in the same layout as JustCreated: no new pixels.
  tags: ["no-vrt"],
  args: {
    accounts: true,
    client: clientFor([]),
    tokens: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("no-tokens")).toBeInTheDocument();
    await userEvent.type(canvas.getByLabelText("Name"), "CI bot");
    await userEvent.selectOptions(canvas.getByLabelText("Scope"), "read");
    await userEvent.click(canvas.getByRole("button", { name: "Create token" }));
    const created = await canvas.findByTestId("new-token");
    await expect(created).toHaveTextContent('Token "CI bot" created');
    await expect(canvas.getByLabelText("The new token")).toHaveValue(
      "rhz_pat_fake100",
    );
    const list = within(await canvas.findByTestId("token-list"));
    await expect(list.getByText("CI bot")).toBeInTheDocument();
    await expect(list.getByText("read only")).toBeInTheDocument();
  },
};

/** A server without accounts (folder mode) has no tokens to make. */
export const NoAccounts: Story = {
  tags: ["no-vrt"],
  args: {
    accounts: false,
    tokens: [],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "need a Rhizome server that keeps accounts",
    );
    await expect(canvas.queryByTestId("new-token-form")).toBeNull();
  },
};

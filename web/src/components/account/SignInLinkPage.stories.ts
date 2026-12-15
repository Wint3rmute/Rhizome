import type { Meta, StoryObj } from "@storybook/svelte";
import { expect, userEvent, waitFor, within } from "storybook/test";
import SignInLinkPage from "./SignInLinkPage.svelte";
import { toastState } from "../../ToastState.svelte";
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

/** A client whose link peeks fine but is used up before the button press. */
function clientUsedBeforeSignIn(): AccountClient {
  const ada = fakeAccount("ada", { displayName: "Ada Lovelace" });
  const server = makeFakeAccountServer({ users: [ada] });
  server.links.set("link", "ada");
  return new AccountClient({
    fetch: (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url === "/api/auth/link" && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({ message: "the sign-in link is not valid" }),
            {
              status: 400,
              headers: { "content-type": "application/json" },
            },
          ),
        );
      }
      return server.fetch(input, init);
    },
  });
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

/** Entering the link names who it signs in as before the button is pressed. */
export const BeforeSignIn: Story = {
  args: {
    token: "link",
    client: client(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { name: "Sign in as Ada Lovelace" }),
    ).toBeInTheDocument();
    await expect(await canvas.findByText("@ada")).toBeInTheDocument();
    await expect(
      await canvas.findByText(/This one-time link signs this browser in as/),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Sign in" }),
    ).toBeInTheDocument();
  },
};

/** Signing in shows a toast and leaves for the projects. */
export const SignIn: Story = {
  tags: ["no-vrt"],
  args: {
    token: "link",
    client: client(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("@ada")).toBeInTheDocument();
    const navigations: unknown[][] = [];
    const onGoto = (event: Event) => {
      navigations.push((event as CustomEvent<unknown[]>).detail);
    };
    window.addEventListener("storybook:goto", onGoto);
    try {
      await userEvent.click(canvas.getByRole("button", { name: "Sign in" }));
      await waitFor(() => {
        void expect(toastState.toasts.map((toast) => toast.message)).toContain(
          "Signed in as Ada Lovelace",
        );
        void expect(navigations).toEqual([["/projects"]]);
      });
    } finally {
      window.removeEventListener("storybook:goto", onGoto);
      for (const toast of [...toastState.toasts]) {
        toastState.dismiss(toast.id);
      }
    }
  },
};

/** A link that stops working between the peek and the button press. */
export const LinkUsedBeforeSignIn: Story = {
  tags: ["no-vrt"],
  args: {
    token: "link",
    client: clientUsedBeforeSignIn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("@ada")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "Sign in" }));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "the sign-in link is not valid",
    );
    await expect(canvas.queryByText("@ada")).not.toBeInTheDocument();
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

import { createNewProject } from "./helpers";
import { expect, type Page, test } from "./fixtures";

// Who else has a project open (Live sync 7): each person sees the others in
// the navbar, once each and never themselves, with what they have open and
// a ring on whoever holds the lock.

type Rhizome = (...args: string[]) => Promise<string>;

/** Makes the account `handle` with the CLI and signs `page` in as it. */
async function signIn(
  page: Page,
  rhizome: Rhizome,
  handle: string,
  name: string,
): Promise<void> {
  await rhizome("users", "add", handle, "--name", name);
  const link = (await rhizome("users", "sign-in-link", handle)).trim();
  await page.goto(link);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/projects$/);
}

test("people see who else has the project open and where", async ({
  page,
  browser,
  baseURL,
  rhizome,
}) => {
  await signIn(page, rhizome, "ada", "Ada Lovelace");
  const id = await createNewProject(page, "Drone");
  const grace = await (await browser.newContext({ baseURL })).newPage();
  await signIn(grace, rhizome, "grace", "Grace Hopper");

  await page.goto(`/projects/${id}/overview`);
  await expect(page.getByTestId("presence")).toHaveCount(0);

  await grace.goto(`/projects/${id}/overview`);
  // Ada still holds the lock from creating the project.
  const ada = grace.getByTestId("presence-avatar");
  await expect(ada).toHaveCount(1);
  await expect(ada).toHaveAttribute("data-holding", "true");
  await expect(ada).toHaveAttribute(
    "title",
    "Ada Lovelace · Overview · editing",
  );
  await expect(ada).toHaveText("AL");

  // Ada sees Grace, and follows her to another page without a reload.
  const seen = page.getByTestId("presence-avatar");
  await expect(seen).toHaveAttribute("title", "Grace Hopper · Overview");
  // A page load is a new socket: Grace may blink out and back.
  await grace.goto(`/projects/${id}/code`);
  await expect(seen).toHaveAttribute("title", "Grace Hopper · Code");

  // A second tab of Grace's is still one Grace.
  const again = await grace.context().newPage();
  await again.goto(`/projects/${id}/overview`);
  await expect(again.getByTestId("presence-avatar")).toHaveCount(1);
  await expect(seen).toHaveCount(1);

  // The list says the rest.
  await page
    .getByRole("button", { name: "Also viewing: Grace Hopper" })
    .click();
  await expect(page.getByTestId("presence-row")).toContainText("Grace Hopper");

  // Grace leaves: she is gone from Ada's bar.
  await grace.close();
  await again.close();
  await expect(page.getByTestId("presence")).toHaveCount(0);
});

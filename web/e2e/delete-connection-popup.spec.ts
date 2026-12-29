import { expect, test } from "./fixtures";
import {
  createNewProject,
  replaceModel,
  seedView,
  storedFiles,
} from "./helpers";

// The "Delete connection" dialog replaces the browser prompt: it names the
// connection and both endpoints, and the port cleanup is a separate,
// unchecked-by-default choice. Connection + ports are one undoable step.

const LINKED = `component "a" {
  leaf = true

  port "out" {
  }
}

component "b" {
  leaf = true

  port "in" {
  }
}

system "main" {
  instance "a" { source = "a" }
  instance "b" { source = "b" }

  connection "link" {
    from = "a/out"
    to   = "b/in"
  }
}
`;

async function modelText(
  page: import("@playwright/test").Page,
): Promise<string> {
  const files = await storedFiles(page);
  return files["main.hcl"] ?? files["main.hcl"] ?? "";
}

async function openModeling(
  page: import("@playwright/test").Page,
  name: string,
  hcl: string,
): Promise<void> {
  const id = await createNewProject(page, name);
  await replaceModel(page, hcl);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  // A freshly seeded view starts with nothing placed. Checking the component
  // rows places them, which makes the connection appear in the sidebar (a
  // connection is only listed when both endpoints are placed).
  const boxes = page
    .getByTestId("model-browser")
    .locator('li input[type="checkbox"]');
  // The components tree renders after the connections list; its first box
  // must exist before counting, or only the (disabled) connection is seen.
  await expect(boxes.first()).toBeEnabled();
  for (let i = 0; i < (await boxes.count()); i++) {
    const box = boxes.nth(i);
    if (!(await box.isChecked())) await box.check();
  }
}

async function openDeleteDialog(page: import("@playwright/test").Page) {
  const row = page.getByTestId("connection-row-link");
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole("button", { name: "Delete connection link" }).click();
  const modal = page.getByTestId("delete-connection-modal");
  await expect(modal).toBeVisible();
  return modal;
}

test("a shared port is kept while the unshared one is removed", async ({
  page,
}) => {
  await openModeling(
    page,
    "E2E delete connection shared port",
    `component "a" {
  leaf = true

  port "out" {
  }
}

component "b" {
  leaf = true

  port "in" {
  }

  port "spare" {
  }
}

system "main" {
  instance "a" { source = "a" }
  instance "b" { source = "b" }

  connection "one" {
    from = "a/out"
    to   = "b/in"
  }

  connection "two" {
    from = "a/out"
    to   = "b/spare"
  }
}
`,
  );
  const modal = page.getByTestId("delete-connection-modal");
  await expect(modal).toBeHidden();
  const row = page.getByTestId("connection-row-one");
  await row.hover();
  await row.getByRole("button", { name: "Delete connection one" }).click();
  await expect(modal).toBeVisible();
  await modal.getByTestId("delete-connection-kept-port").first().waitFor();
  await modal.getByTestId("delete-connection-remove-ports").check();
  await expect(
    modal.getByTestId("delete-connection-port-conflict"),
  ).toContainText("Only in will be removed");
  await expect(
    modal.getByTestId("delete-connection-port-conflict"),
  ).toContainText("also used by");
  await modal.getByTestId("delete-connection-confirm").click();

  await expect(modal).toBeHidden();
  await expect
    .poll(async () => (await modelText(page)).includes('connection "one"'), {
      timeout: 10_000,
    })
    .toBe(false);
  const hcl = await modelText(page);
  expect(hcl).toContain('port "out"');
  expect(hcl).toContain('port "spare"');
  expect(hcl).not.toContain('port "in"');
  expect(hcl).toContain('connection "two"');
});

test("a single port can be selected while the other is kept", async ({
  page,
}) => {
  await openModeling(page, "E2E delete connection selective", LINKED);
  const modal = await openDeleteDialog(page);
  const boxes = modal.getByTestId("delete-connection-port-checkbox");
  await expect(boxes).toHaveCount(2);
  await boxes.nth(0).check();
  await expect(
    modal.getByTestId("delete-connection-port").nth(0),
  ).toContainText("Will be removed");
  await expect(
    modal.getByTestId("delete-connection-port").nth(1),
  ).toContainText("Keep");
  await modal.getByTestId("delete-connection-confirm").click();

  await expect
    .poll(async () => (await modelText(page)).includes('connection "link"'), {
      timeout: 10_000,
    })
    .toBe(false);
  const hcl = await modelText(page);
  expect(hcl).not.toContain('port "out"');
  expect(hcl).toContain('port "in"');
});

// Names are unique within a system, not across systems: with a `link` in both
// `alpha` (listed first) and `beta`, deleting `link` from a view over `beta`
// removes beta's, not the first one by name.
const TWO_SYSTEMS = `component "box" {
  leaf = true
  port "p" {}
  port "q" {}
}

system "alpha" {
  instance "a1" { source = "box" }
  instance "a2" { source = "box" }

  connection "link" {
    full_name = "Alpha link"
    from      = "a1/p"
    to        = "a2/p"
  }
}

system "beta" {
  instance "b1" { source = "box" }
  instance "b2" { source = "box" }

  connection "link" {
    full_name = "Beta link"
    from      = "b1/q"
    to        = "b2/q"
  }
}
`;

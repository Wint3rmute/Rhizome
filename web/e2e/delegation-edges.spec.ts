import { expect, test } from "./fixtures";
import {
  createNewProject,
  replaceModel,
  storedFiles,
  viewFile,
} from "./helpers";

// Delegation (SPEC/view-rendering.md §6.9): the boundary dot forwards inward with one segment
// per hop, arrowed by flow direction. Closed box shows only the assembly
// edge; opening the box adds the internal segment; hiding the child removes
// it again. The delegation row is never badged `Projected`.
const MODEL = `protocol "sig" {}
component "leaf" {
  leaf = true
  port "http" {
    protocol = "sig"
    role     = "provider"
  }
}
component "svc" {
  port "api" { external = true }
  instance "proxy" { source = "leaf" }
  connection "api-delegation" {
    from = "./api"
    to   = "proxy/http"
  }
}
component "user" {
  leaf = true
  port "out" {
    protocol = "sig"
    role     = "consumer"
  }
}
system "app" {
  instance "user" { source = "user" }
  instance "svc" { source = "svc" }
  connection "forecast" {
    from = "user/out"
    to   = "svc/api"
  }
}
`;

test("a proxy boundary dot drags and persists like a real port", async ({
  page,
}) => {
  const id = await createNewProject(page, "E2E delegation port drag");
  await replaceModel(page, MODEL);
  await page.goto(`/projects/${id}/modeling`);
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();

  const tree = page.getByTestId("model-browser");
  const canvas = page.getByTestId("diagram-canvas");

  async function place(name: string): Promise<void> {
    const button = tree.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    const item = button.locator("xpath=parent::*");
    await item.getByRole("checkbox").check();
  }

  await place("user");
  await place("svc");
  await tree.getByRole("button", { name: "svc", exact: true }).click();

  const dot = canvas.getByTestId("diagram-port").filter({ hasText: "api" });
  await expect(dot).toBeVisible();
  // Hit-area circle + square pin: the boundary dot is interactive.
  await expect(dot.getByTestId("diagram-port-pin")).toHaveCount(1);
  const start = await dot.locator("circle").first().boundingBox();
  if (!start) throw new Error("no boundary port dot box");
  const cx = start.x + start.width / 2;
  const cy = start.y + start.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 60, { steps: 8 });
  await page.mouse.up();

  const viewText = async (): Promise<string> =>
    viewFile(await storedFiles(page));
  await expect
    .poll(() => viewText(page), { timeout: 10_000 })
    .toContain('port "api"');

  await page.reload();
  await expect(page.getByTestId("diagram-toolbar")).toBeVisible();
  await expect
    .poll(() => viewText(page), { timeout: 10_000 })
    .toContain('port "api"');
});

// Alt-dragging from an existing boundary dot into a child opens the dialog
// in delegation mode: the outer end is the scope itself, so it inherits.
// The outside edge exists first (as in the real flow), so the api dot renders.
const DIALOG_MODEL = `component "leaf" {
  leaf = true
  port "http" {
    protocol = "sig"
  }
}
component "svc" {
  port "api" { external = true }
  instance "proxy" { source = "leaf" }
}
component "user" {
  leaf = true
  port "out" { protocol = "sig" }
}
system "app" {
  instance "user" { source = "user" }
  instance "svc" { source = "svc" }
  connection "forecast" {
    from = "user/out"
    to   = "svc/api"
  }
}
`;

// Conversion ("move type inward"): the outer already declares a type, so
// alt-dragging it into a child converts it into a proxy in one atomic step.
// The dialog names the moved protocol and Create stays enabled.
const CONVERSION_MODEL = `protocol "https" { leaf = true }
component "caddy" { leaf = true }
component "ovh" {
  port "https" {
    protocol = "https"
    external = true
  }
  instance "Caddy" { source = "caddy" }
}
component "user" {
  leaf = true
  port "out" { protocol = "https" }
}
system "app" {
  instance "user" { source = "user" }
  instance "ovh" { source = "ovh" }
  connection "wan" {
    from = "user/out"
    to   = "ovh/https"
  }
}
`;

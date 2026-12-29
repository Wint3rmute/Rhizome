import { expect, test } from "./fixtures";
import {
  createFromExample,
  createNewProject,
  replaceModel,
  storedFiles,
  viewFile,
} from "./helpers";

// A projected port dot drags along its ancestor's outline exactly like a
// real one, and the spot persists per view as `port "<rel>/<port>"`.
// Starting a connection from a projected dot is refused: projected ports are
// view-level representations, never system endpoints (SPEC/view-rendering.md §6.4).
const MODEL = `protocol "sig" {}
component "sense" {
  leaf = true
  port "out" {
    protocol = "sig"
    role     = "provider"
  }
}
component "mod-a" {
  instance "sen-a" {
    source = "sense"
  }
}
component "mod-c" {
  instance "sen-c" {
    source = "sense"
  }
}
system "bench" {
  instance "A" {
    source = "mod-a"
  }
  instance "C" {
    source = "mod-c"
  }
  connection "low-link" {
    from = "A/sen-a/out"
    to   = "C/sen-c/out"
  }
}
`;

async function viewText(
  page: import("@playwright/test").Page,
): Promise<string> {
  return viewFile(await storedFiles(page));
}

const pollView = (page: import("@playwright/test").Page) =>
  expect.poll(() => viewText(page), { timeout: 10_000 });

test("embeds and the gallery draw projected connections too", async ({
  page,
}) => {
  const id = await createFromExample(
    page,
    /Quadcopter Drone/,
    "E2E projected connections",
  );
  // The view places the drone, but not the radio inside it that this
  // connection ends at.
  const view = "mission-projected";
  const edges = page.getByTestId("diagram-edge");

  for (const place of ["modeling", "embed"]) {
    await page.goto(`/projects/${id}/${place}/${view}.hcl`);
    await expect(edges).toHaveCount(1);
    await expect(edges).toContainText("drone-control");
  }

  await page.goto(`/projects/${id}/overview`);
  const gallery = page.getByTestId("overview-gallery");
  const next = gallery.getByRole("button", { name: "Next view" });
  const name = gallery.getByTestId("gallery-view-name");
  await expect(async () => {
    if ((await name.textContent()) !== view) await next.click();
    await expect(name).toHaveText(view, { timeout: 100 });
  }).toPass();
  await expect(edges).toHaveCount(1);
  await expect(edges).toContainText("drone-control");
});

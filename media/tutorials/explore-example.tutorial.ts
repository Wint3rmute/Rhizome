import { tutorial } from "./director";

tutorial(
  { slug: "explore-example", title: "Explore an example project" },
  async (t, page) => {
    await t.click(
      page.getByRole("button", { name: "Learn by example" }),
      "Start from one of the example projects that ship with Rhizome.",
    );
    await t.click(
      page.getByRole("button", { name: /Quadcopter Drone/ }),
      "Pick the Quadcopter Drone and give your copy a name.",
      { prompt: "My drone" },
    );
    await t.click(
      page
        .locator(".tour-root")
        .getByRole("dialog")
        .getByRole("button", { name: "Skip" }),
      "Skip the guided tour for now. You can restart it from Application Settings.",
    );
    await t.show(
      page.getByTestId("diagnostics-status-bar"),
      "The status bar sums up the model: its warnings and completion score.",
    );
    await t.click(
      page.getByRole("link", { name: "Modeling" }),
      "Open Modeling to work on the system's diagrams.",
    );
  },
);

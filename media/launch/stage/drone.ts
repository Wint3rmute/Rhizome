// The drone example as the engine sees it, before and after the change that
// the video makes to it.
import type { ViewDefinition } from "rhizome";
import {
  compile_system,
  parse_views,
  view_scene,
} from "../../../web/src/rhizome_wasm_wrapper";
import {
  fitCamera,
  sceneBounds,
  type Camera,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/blend";
import {
  buildReadOnlyScene,
  type DiagramScene,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/scene";
import { CANVAS } from "../../remotion/src/launch/script";

const files = import.meta.glob("../../../examples/drone/**/*.hcl", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** The connections that the change takes out of the model. */
const CUT = ["i2c-baro", "spi-imu"];

/** The camera that fits all of `scene` on the canvas. */
export function fit(scene: DiagramScene): Camera {
  const bounds = sceneBounds(scene);
  if (!bounds) throw new Error("nothing to show");
  return fitCamera(bounds, CANVAS);
}

/** Call it once the engine is initialised. */
export function loadDrone() {
  const sources = Object.entries(files)
    .filter(([path]) => !/\/(views|flows|scripts)\//.test(path))
    .map(([path, content]) => ({
      filename: path.split("/drone/")[1]!,
      content,
    }));
  const before = compile_system(sources);
  const after = compile_system(
    sources.map(({ filename, content }) => ({
      filename,
      content: CUT.reduce(
        (text, label) =>
          text.replace(
            new RegExp(`\\n  connection "${label}" \\{.*?\\n  \\}\\n`, "s"),
            "\n",
          ),
        content,
      ),
    })),
  );

  // What the compiler has to say about the change, and didn't before it.
  const said = new Set(before.diagnostics().map(({ message }) => message));
  const news = after
    .diagnostics()
    .filter(({ code, message }) => code === "W003" && !said.has(message));
  const warnings = [...new Map(news.map((d) => [d.message, d])).values()];
  if (!warnings.length) throw new Error("the change raises no warning");

  const views = new Map(
    Object.entries(files)
      .filter(([path]) => path.includes("/views/"))
      .flatMap(([, content]) => parse_views(content))
      .map((view) => [view.label, view]),
  );
  const models = { before: before.model(), after: after.model() };
  return {
    warnings,
    viewOf(name: string): ViewDefinition {
      const view = views.get(name);
      if (!view) throw new Error(`no view ${name}`);
      return view;
    },
    /** What `view` shows of the model, as it is or after the change. */
    scene: (
      view: ViewDefinition,
      when: keyof typeof models = "before",
    ): DiagramScene => buildReadOnlyScene(view_scene(models[when], view)),
  };
}

export type Drone = ReturnType<typeof loadDrone>;

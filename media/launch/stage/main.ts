// The diagram canvas of the launch video: the app's own, fed one frame at a
// time by capture.mjs.
import { mount } from "svelte";
import init from "rhizome";
import "./stage.css";
import { blendCamera } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/blend";
import type {
  DiagramNode,
  DiagramScene,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/scene";
import {
  ALERT_AT,
  OVERVIEW,
  framesOf,
  OVERVIEW_FRAMES,
  type Beat,
} from "../../remotion/src/launch/script";
import { badge } from "./badge";
import Card from "./Card.svelte";
import { fit, loadDrone, type Drone } from "./drone";
import { swarmOf } from "./morph";
import Stage from "./Stage.svelte";
import { stage } from "./state.svelte";
import { during, eased } from "./time";

/** How far the diagram moves over, in pixels, to make room for diagnostics. */
const ROOM = 330;

/** The names of the diagram come in with it; the swarm has none. */
const words = (opacity: number) =>
  document.documentElement.style.setProperty("--words", String(opacity));

/** Sets `window.launchFrame`, which puts a frame of the video on the stage. */
function direct(drone: Drone): void {
  const swarm = swarmOf(drone, drone.viewOf("drone"), OVERVIEW_FRAMES);
  const controller = swarmOf(
    drone,
    drone.viewOf("flight-controller"),
    OVERVIEW_FRAMES,
  );
  /** The labels of the components that the warnings are about. */
  const orphaned = new Set(
    drone.warnings.map(({ message }) => message.split("`")[1]!),
  );

  const show = (viewKey: string, scene: DiagramScene, camera = fit(scene)) =>
    Object.assign(stage, { viewKey, scene, camera });

  /** The change to the view on the stage, and what verification makes of it. */
  const verify = (since: number, length: number, broken: boolean) => {
    const at = since / length;
    const view = drone.viewOf("flight-controller");
    const full = drone.scene(view);
    const cut = drone.scene(view, "after");
    const camera = fit(full);
    // The connections go, and then the model is checked.
    const kept = new Set(cut.edges.map((edge) => edge.id));
    const gone = broken ? during(at, 0.12, 0.2) : 0;
    const scene =
      gone === 1
        ? cut
        : {
            ...full,
            edges: full.edges.map((edge) => ({
              ...edge,
              opacity: kept.has(edge.id) ? 1 : 1 - gone,
            })),
          };
    const order = [...scene.nodes]
      .sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y)
      .map((node) => node.id);
    const nodes = scene.nodes.flatMap((node): DiagramNode[] => {
      const turn = order.indexOf(node.id) / Math.max(1, order.length - 1);
      const due = since - length * (0.28 + 0.2 * turn);
      const warned = broken && orphaned.has(node.id.split("/").at(-1)!);
      const checks = badge(node, due, camera.zoom, 0.75, warned);
      const amber = warned && checks.length > 0;
      return [amber ? { ...node, color: "amber" } : node, ...checks];
    });
    const aside = broken ? eased(at, ALERT_AT - 0.06, ALERT_AT + 0.08) : 0;
    show(
      "flight-controller",
      { ...scene, nodes },
      { ...camera, x: camera.x - (ROOM * aside) / camera.zoom },
    );
  };

  /** Frame `frame` of the video, `since` frames into a beat of `length`. */
  const play = (
    action: Beat["show"],
    frame: number,
    since: number,
    length: number,
  ) => {
    if (action === "verify" || action === "sync" || action === "alert") {
      words(1);
      verify(action === "sync" ? length : since, length, action === "alert");
      return;
    }
    // Hold the drone for two seconds, then reverse its morph before
    // the same moving cloud resolves into the controller.
    const returning = action === "perspectives" && since < framesOf(1.5);
    const target = action === "perspectives" && !returning ? controller : swarm;
    const t =
      action === "cloud"
        ? 0
        : action === "derive"
          ? during(since, 0, length - framesOf(2))
          : returning
            ? 1 - during(since, 0, framesOf(1.5))
            : during(since, framesOf(1.5), framesOf(4));
    words(during(t, 0.72, 1));
    show(
      "swarm",
      t === 1 ? target.target : target.scene(frame, t),
      blendCamera(target.camera, target.targetCamera, eased(t, 0.08, 0.8)),
    );
  };

  window.launchFrame = (frame: number) => {
    let start = 0;
    for (const beat of OVERVIEW) {
      const length = framesOf(beat.seconds);
      if (frame < start + length) {
        play(beat.show, frame, frame - start, length);
        return;
      }
      start += length;
    }
  };
}

async function run(): Promise<void> {
  await init();
  const drone = loadDrone();
  const target = document.getElementById("stage")!;
  if (location.search === "?card") {
    mount(Card, { target, props: { rows: drone.warnings } });
  } else {
    direct(drone);
    window.launchFrame(0);
    mount(Stage, { target });
  }
  window.launchReady = true;
}

declare global {
  interface Window {
    launchFrame: (frame: number) => void;
    launchReady?: boolean;
  }
}

void run();

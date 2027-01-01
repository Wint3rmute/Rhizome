// The swarm of loose components, and the way from it to the drone diagram.
import { interpolatePaths } from "@remotion/paths";
import type { LabelLayout, ViewDefinition } from "rhizome";
import {
  blendCamera,
  sceneBounds,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/blend";
import { drawingOf } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/drawing";
import {
  boxCenter,
  type Box,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/geometry";
import type {
  DiagramNode,
  DiagramScene,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/scene";
import {
  CANVAS,
  FPS,
  framesOf,
  DRAW_START,
  CLOUD_RETURN,
  swarmFrame,
} from "../../remotion/src/launch/script";

import { fit, type Drone } from "./drone";
import { swim, type Point } from "./swarm";
import { during, eased, mix } from "./time";

// The loose components of the swarm, before there is any view of them.
const SWARM = [
  "mission/drone/battery",
  "mission/drone/esc",
  "mission/drone/flight-controller",
  "mission/drone/flight-controller/mcu",
  "mission/drone/flight-controller/imu",
  "mission/drone/flight-controller/barometer",
  "mission/drone/gps-rcvr",
  "mission/drone/camera",
  "mission/drone/vtx",
  "mission/drone/radio-rx",
  "mission/ground-station/transmitter",
  "mission/ground-station/pc",
];
/** The side of a box in the swarm, hardly more than its icon. */
const SMALL = 40;
const ICON = 22;
/** Assembly progress at the start of routing, the port reveal and handoff. */
export const BENDING = 0.53;
export const PORTS = 0.725;
export const ROUTED = 0.81;
/** Play six extra seconds of swarm motion before the drone assembles. */
const OPENING_ADVANCE = framesOf(6);

/** A box of the swarm, with its icon alone in the middle. */
const bare = (size: number): LabelLayout => ({
  icon: { x: (size - ICON) / 2, y: (size - ICON) / 2, size: ICON },
  text: { x: size / 2, y: size / 2, anchor: "middle", font: 1 },
});

/**
 * The swarm that turns into `view`, for `frames` frames of the video.
 */
export function swarmOf(
  drone: Drone,
  view: ViewDefinition,
  frames: number,
  cloudCenter?: Point,
) {
  const target = drone.scene(view);
  const goals = new Map(target.nodes.map((node) => [node.id, node]));
  const drawing = drawingOf(target);
  const layouts = new Map(
    drawing.nodes.map(({ node, label }) => [node.id, label]),
  );
  const routes = new Map(
    drawing.edges.map(({ edge, path }) => [edge.id, path]),
  );
  const origin = boxCenter(sceneBounds(target)!);
  const camera = {
    zoom: 2,
    x: origin.x - CANVAS.width / 4,
    y: origin.y - CANVAS.height / 4,
  };

  const targetCamera = fit(target);
  // Pan the camera and loose boxes together so only the grid moves beneath
  // them. Finish the pan before the diagram's own routes appear.
  const start = cloudCenter ?? origin;
  const panEnd = 0.68;
  const pan = (t: number) => {
    const remaining = 1 - eased(t, 0.08, panEnd);
    return {
      x: (start.x - origin.x) * remaining,
      y: (start.y - origin.y) * remaining,
    };
  };
  const cameraAt = (t: number) => {
    const view = blendCamera(camera, targetCamera, eased(t, 0.08, 0.8));
    const offset = pan(t);
    return { ...view, x: view.x + offset.x, y: view.y + offset.y };
  };

  // Every component of the swarm, and the connections between them.
  const { filter: _, ...unfiltered } = view;
  const all = drone.scene({
    ...unfiltered,
    label: "swarm",
    notes: [],
    nodes: SWARM.map((component) => ({
      component,
      ports: [],
      x: 0,
      y: 0,
      width: SMALL,
      height: SMALL,
    })),
  } as ViewDefinition);
  const members = SWARM.map((key) => {
    const node = all.nodes.find((node) => node.id === key);
    if (!node) throw new Error(`no component ${key}`);
    return node;
  });
  const place = new Map(members.map((node, i) => [node.index, i]));
  const links = all.edges.flatMap(({ id, from, to }) => {
    const a = place.get(from);
    const b = place.get(to);
    return a === undefined || b === undefined || a === b ? [] : [{ id, a, b }];
  });

  // The swarm surges as each diagram forms and as the drone collapses.
  let elapsed = 0;
  const clocks = Array.from(
    { length: Math.ceil(swarmFrame(frames)) + 1 },
    (_, frame) => {
      const seconds = frame / FPS;
      const surge = (at: number) => Math.exp(-(((seconds - at) / 0.42) ** 2));
      // Spread the advance across the opening so the cloud keeps the pace
      // of the returning swarm and reaches the same positions at assembly.
      const clock = elapsed + OPENING_ADVANCE * Math.min(frame / DRAW_START, 1);
      const draw = DRAW_START / FPS;
      const back = CLOUD_RETURN / FPS;
      elapsed +=
        0.68 +
        0.12 * Math.sin(seconds * 2.7) +
        0.75 * (surge(draw + 0.05) + surge(back - 0.15) + surge(back + 1.05));
      return clock;
    },
  );
  const swum = swim({
    count: SWARM.length,
    links: links.map(({ a, b }) => [a, b]),
    frames: Math.ceil(elapsed) + OPENING_ADVANCE + FPS,
    fps: FPS,
    radius: { x: 100, y: 65 },
  });
  const path = clocks.map((clock) => {
    const i = Math.floor(clock);
    return swum[i]!.map((at, k) => ({
      x: mix(at.x, swum[i + 1]![k]!.x, clock - i),
      y: mix(at.y, swum[i + 1]![k]!.y, clock - i),
    }));
  });
  // The nodes land in a wave, the left-most first.
  const landing = new Map(
    [...target.nodes]
      .sort((a, b) => a.box.x - b.box.x)
      .map((node, i, all) => [node.id, 0.115 + (0.25 * i) / (all.length - 1)]),
  );

  const scene = (
    frame: number,
    t: number,
    returning: boolean,
  ): DiagramScene => {
    const showDetails = t >= (returning ? ROUTED : PORTS);
    const sample = swarmFrame(frame);
    const n = Math.floor(sample);
    const squeeze = 1 - 0.18 * Math.sin(Math.PI * during(t, 0, 0.31));
    const at = path[n]!.map(({ x, y }, i) => {
      const next = path[n + 1]![i]!;
      return {
        x: origin.x + squeeze * mix(x, next.x, sample - n),
        y: origin.y + squeeze * mix(y, next.y, sample - n),
      };
    });
    const offset = pan(t);
    const boxes = new Map<number, Box>();
    // What only the diagram has, such as the box around the drone.
    const nodes: DiagramNode[] = target.nodes
      .filter((node) => !SWARM.includes(node.id))
      .map((node) => ({ ...node, opacity: during(t, 0.45, 0.8) }));

    members.forEach((member, i) => {
      const here = at[i]!;
      const goal = goals.get(member.id);
      let box: Box;
      let node: DiagramNode;
      if (goal) {
        const p = eased(t, landing.get(goal.id)!, landing.get(goal.id)! + 0.36);
        const to = boxCenter(goal.box);
        // Arc in opposite directions and grow only after leaving the cluster.
        const bend = (i % 2 ? 1 : -1) * Math.sin(p * Math.PI) * 0.14;
        const growth = eased(p, 0.22, 1);
        const width = mix(SMALL, goal.box.width, growth);
        const height = mix(SMALL, goal.box.height, growth);
        box = {
          x: mix(here.x, to.x, p) - bend * (to.y - here.y) - width / 2,
          y: mix(here.y, to.y, p) + bend * (to.x - here.x) - height / 2,
          width,
          height,
        };
        node = {
          ...goal,
          labelTween: {
            from: bare(SMALL),
            to: layouts.get(goal.id)!,
            t: growth,
          },
          ports: showDetails ? goal.ports : [],
        };
      } else {
        // The parts of the flight controller fold into it, and what the view
        // leaves out drifts off.
        const parent = member.id.split("/").slice(0, -1);
        const home =
          parent.length > 2 ? goals.get(parent.join("/")) : undefined;
        const p = eased(t, 0.05, 0.55);
        const towards = home
          ? boxCenter(home.box)
          : {
              x: origin.x + (here.x - origin.x) * 3,
              y: origin.y + (here.y - origin.y) * 3,
            };
        const size = home ? mix(SMALL, SMALL / 2, p) : SMALL;
        box = {
          x: mix(here.x, towards.x, p) - size / 2,
          y: mix(here.y, towards.y, p) - size / 2,
          width: size,
          height: size,
        };
        const { parentIndex, ...plain } = member;
        node = {
          ...plain,
          opacity: 1 - during(t, 0.15, 0.5),
          labelTween: { from: bare(size), to: bare(size), t: 0 },
        };
      }
      box.x += offset.x;
      box.y += offset.y;
      node.box = { ...node.box, ...box };
      boxes.set(member.index, box);
      nodes.push(node);
    });

    // Both paths come from the canvas. Bend each moving guide into its
    // connection's route, then let the real edge take over at the same path.
    // Match by id: motor-control and power-bec connect the same two boxes.
    const bend = eased(t, BENDING, ROUTED);
    const lines = links.flatMap(({ id, a, b }) => {
      if (bend === 1) return [];
      const route = routes.get(id);
      const opacity = route ? 1 : 1 - during(t, 0, 0.3);
      if (opacity === 0) return [];
      const from = boxes.get(members[a]!.index)!;
      const to = boxes.get(members[b]!.index)!;
      const start = boxCenter(from);
      const dx = boxCenter(to).x - start.x;
      const dy = boxCenter(to).y - start.y;
      const clip = (box: Box) =>
        Math.min(
          box.width / 2 / Math.abs(dx || 1e-9),
          box.height / 2 / Math.abs(dy || 1e-9),
        );
      const [s, e] = [clip(from), 1 - clip(to)];
      if (s >= e) return [];
      const points = [s, e].map((k) => ({
        x: start.x + dx * k,
        y: start.y + dy * k,
      }));
      const line = { id, kind: "guide" as const, points, opacity };
      if (!route || bend === 0) return [line];
      return [
        {
          ...line,
          tweenPath: (path: string) =>
            interpolatePaths(bend, [0, 1], [path, route]),
        },
      ];
    });

    return {
      nodes,
      lines,
      edges: showDetails ? target.edges : [],
      notes: [],
      overlays: [],
    };
  };

  return {
    origin,
    cameraAt,
    target,
    scene,
  };
}

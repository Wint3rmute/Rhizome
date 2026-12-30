// The swarm of loose components, and the way from it to the drone diagram.
import type { LabelLayout, ViewDefinition } from "rhizome";
import { sceneBounds } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/blend";
import { drawingOf } from "../../../web/src/routes/projects/[namespace]/[project]/modeling/drawing";
import {
  boxCenter,
  type Box,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/geometry";
import type {
  DiagramNode,
  DiagramScene,
} from "../../../web/src/routes/projects/[namespace]/[project]/modeling/scene";
import { CANVAS, FPS, framesOf } from "../../remotion/src/launch/script";
import { badge } from "./badge";
import { fit, type Drone } from "./drone";
import { swim } from "./swarm";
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
/** How slowly the swarm's own time runs, so that it drifts and can be read. */
const CALM = 0.2;
/** How long it has been swimming when the video meets it, as a school. */
const WARM = framesOf(6);

/** A box of the swarm, with its icon alone in the middle. */
const bare = (size: number): LabelLayout => ({
  icon: { x: (size - ICON) / 2, y: (size - ICON) / 2, size: ICON },
  text: { x: size / 2, y: size / 2, anchor: "middle", font: 1 },
});

/**
 * The swarm that turns into `view`, for `frames` frames of the video. Its
 * members are verified in the order they stand in on the frame `checkedAt`.
 */
export function swarmOf(
  drone: Drone,
  view: ViewDefinition,
  frames: number,
  checkedAt: number,
) {
  const target = drone.scene(view);
  const goals = new Map(target.nodes.map((node) => [node.id, node]));
  const layouts = new Map(
    drawingOf(target).nodes.map(({ node, label }) => [node.id, label]),
  );
  const origin = boxCenter(sceneBounds(target)!);
  const camera = {
    zoom: 2,
    x: origin.x - CANVAS.width / 4,
    y: origin.y - CANVAS.height / 4,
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
  const links = all.edges.flatMap((edge): [number, number][] => {
    const a = place.get(edge.from);
    const b = place.get(edge.to);
    return a === undefined || b === undefined || a === b ? [] : [[a, b]];
  });

  const swum = swim({
    count: SWARM.length,
    links,
    frames: WARM + Math.ceil(frames * CALM) + FPS,
    fps: FPS,
    radius: { x: 215, y: 68 },
  });
  const path = Array.from({ length: frames }, (_, frame) => {
    const clock = WARM + frame * CALM;
    const i = Math.floor(clock);
    return swum[i]!.map((at, k) => ({
      x: mix(at.x, swum[i + 1]![k]!.x, clock - i),
      y: mix(at.y, swum[i + 1]![k]!.y, clock - i),
    }));
  });
  const sweep = members
    .map((_, i) => i)
    .sort((a, b) => path[checkedAt]![a]!.x - path[checkedAt]![b]!.x);

  // The nodes land in a wave, the left-most first.
  const landing = new Map(
    [...target.nodes]
      .sort((a, b) => a.box.x - b.box.x)
      .map((node, i, all) => [node.id, (0.2 * i) / (all.length - 1)]),
  );

  /**
   * The swarm on `frame`, `t` of the way to the diagram. `checked` says how
   * many frames ago each member's checkbox was due.
   */
  const scene = (
    frame: number,
    t: number,
    checked: (member: number) => number,
    shake: number,
  ): DiagramScene => {
    const at = path[frame]!.map(({ x, y }, i) => ({
      x: origin.x + x + shake * Math.sin(i + frame * 1.5),
      y: origin.y + y,
    }));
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
        const p = eased(t, landing.get(goal.id)!, landing.get(goal.id)! + 0.55);
        const to = boxCenter(goal.box);
        const width = mix(SMALL, goal.box.width, p);
        const height = mix(SMALL, goal.box.height, p);
        box = {
          x: mix(here.x, to.x, p) - width / 2,
          y: mix(here.y, to.y, p) - height / 2,
          width,
          height,
        };
        // It takes its colour late in the landing.
        const { color, ...plain } = goal;
        node = {
          ...(p > 0.6 ? goal : plain),
          box: { ...goal.box, ...box },
          labelTween: { from: bare(SMALL), to: layouts.get(goal.id)!, t: p },
          ports: [],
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
        const { color, parentIndex, ...plain } = member;
        node = {
          ...plain,
          box: { ...member.box, ...box },
          opacity: 1 - during(t, 0.15, 0.5),
          labelTween: { from: bare(size), to: bare(size), t: 0 },
        };
      }
      boxes.set(member.index, box);
      nodes.push(node);
      // Over the corner: a box this small has no room inside.
      const opacity = 1 - during(t, 0, 0.2);
      if (opacity > 0) {
        for (const check of badge(node, checked(i), camera.zoom, 1 / 6))
          nodes.push({ ...check, opacity });
      }
    });

    // The connections of the swarm are straight, from edge to edge of the
    // boxes, until the diagram's own routes take over.
    const lines = links.flatMap(([a, b], i) => {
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
      const stays = [a, b].every((m) => goals.has(members[m]!.id));
      const opacity = 1 - (stays ? during(t, 0.6, 0.85) : during(t, 0, 0.3));
      const [s, e] = [clip(from), 1 - clip(to)];
      if (s >= e || opacity <= 0) return [];
      const points = [s, e].map((k) => ({
        x: start.x + dx * k,
        y: start.y + dy * k,
      }));
      return [{ id: `link-${i}`, kind: "guide" as const, points, opacity }];
    });

    // The diagram's connections and ports fade in once its boxes are there.
    const drawn = during(t, 0.68, 0.92);
    for (const node of drawn > 0 ? nodes : []) {
      const ports = goals.get(node.id)?.ports;
      if (ports)
        node.ports = ports.map((port) => ({ ...port, opacity: drawn }));
    }
    return {
      nodes,
      lines,
      edges:
        drawn > 0
          ? target.edges.map((edge) => ({ ...edge, opacity: drawn }))
          : [],
      notes: [],
      overlays: [],
    };
  };

  return {
    camera,
    target,
    targetCamera: fit(target),
    /** Where `member` comes in the verification, 0 the first and 1 the last. */
    turn: (member: number) => sweep.indexOf(member) / (sweep.length - 1),
    scene,
  };
}

// The words and timing of the launch video (media/launch/README.md), shared by
// the Remotion composition and the capture of the diagram canvas.

export const FPS = 30;

/** Where the diagram canvas sits in the 1920x1080 video. */
export const CANVAS = { width: 1920, height: 700 };

export interface Line {
  /** `**word**` stands out. */
  text: string;
  seconds: number;
}

export interface Beat extends Line {
  show: "cloud" | "derive" | "perspectives" | "verify" | "sync" | "alert";
  items?: string[];
}

export const framesOf = (seconds: number): number => Math.round(seconds * FPS);

const draw = framesOf(3);
const hold = framesOf(1);
const returnSpeed = 1.3;
const returnFrames = framesOf(1.5);
const reverse = Math.round(returnFrames / returnSpeed);
const cloud = framesOf(1);
export const DRONE_STILL = draw + Math.floor(hold / 2);

// Sample the original motion at each output frame's midpoint. Both the
// moving components and their progress toward the diagram use this clock.
function returnFrame(elapsed: number): number {
  if (elapsed < 0) return elapsed;
  if (elapsed >= reverse) return elapsed + returnFrames - reverse;
  return (elapsed + 0.5) * returnSpeed - 0.5;
}

export function droneProgress(frame: number): number {
  if (frame < draw) return frame / draw;
  if (frame < draw + hold) return 1;
  return Math.max(
    0,
    1 - (returnFrame(frame - draw - hold) + 1) / (returnFrames + 1),
  );
}

const opening: Beat[] = [
  { text: "Rhizome is a **systems modeler**.", seconds: 2.5, show: "cloud" },
  {
    text: "It lets you create a virtual model of your system and **validate it**, before you build anything.",
    seconds: 6,
    show: "cloud",
  },
  {
    text: "With Rhizome, you no longer have to maintain:",
    seconds: 8,
    show: "cloud",
    items: [
      "Multiple architecture diagrams",
      "Interface control documents",
      "Knowledge bases for your agents",
    ],
  },
];

export const DRAW_START = opening.reduce(
  (sum, beat) => sum + framesOf(beat.seconds),
  0,
);
const returnStart = DRAW_START + draw + hold;
export const CLOUD_RETURN = returnStart + returnFrames;
export const swarmFrame = (frame: number) =>
  returnStart + returnFrame(frame - returnStart);

export const OVERVIEW: Beat[] = [
  ...opening,
  {
    text: "Rhizome can draw diagrams of your model on different **layers of abstraction**..",
    seconds: (draw + hold + reverse + cloud) / FPS,
    show: "derive",
  },
  {
    text: "..and from different **engineering perspectives**",
    seconds: 4,
    show: "perspectives",
  },
  {
    text: "And when you modify your system, all of those things don't drift away..",
    seconds: 4.5,
    show: "verify",
  },
  { text: "Rhizome keeps them **in sync**", seconds: 2.5, show: "sync" },
  { text: "and warns if you **break anything!**", seconds: 6, show: "alert" },
];

const captionFrames = OVERVIEW.reduce(
  (sum, beat) => sum + framesOf(beat.seconds),
  0,
);

/** The diagnostics of the `alert` beat appear this far into it. */
export const ALERT_AT = 0.52;

/** The app's screens as the Application section films them. */
export const SCREEN = { width: 1600, height: 900 };

/** A label beside a screen, pointing at a part of it. */
export interface Callout {
  text: string;
  /** The side of the screen that it stands on. */
  side: "left" | "right" | "bottom";
  /** Where along that side, in parts of its length. */
  at: number;
}

export interface Shot {
  name: "modeling" | "connections" | "flows";
  text: string;
  seconds: number;
  callouts: Callout[];
}

export const SHOTS: Shot[] = [
  {
    name: "modeling",
    text: "This is Rhizome’s **modeling interface**.",
    seconds: 9,
    callouts: [
      { text: "views & components browser", side: "left", at: 0.42 },
      { text: "Inspector", side: "right", at: 0.3 },
      { text: "system model", side: "bottom", at: 0.5 },
    ],
  },
  {
    name: "connections",
    text: "Audit connections inside your system, see how business actions are broken down to **low-level protocols**",
    seconds: 11.5,
    callouts: [
      {
        text: "browse all connections in the system",
        side: "left",
        at: 0.36,
      },
      {
        text: "inspect details of interfaces, connections, protocols",
        side: "right",
        at: 0.52,
      },
      { text: "audit connection breakdowns", side: "bottom", at: 0.48 },
    ],
  },
  {
    name: "flows",
    text: "Describe business processes with **Flows**",
    seconds: 19,
    callouts: [],
  },
];

/** How long the flow shows each of its steps before the next one. */
export const FLOW_STEP_SECONDS = 3.06;

/** The HCL that scrolls by, and the features after the screens. */
export const CODE: Line = {
  text: "Behind every view is the same **code-based model**.",
  seconds: 5.5,
};
/**
 * One slide that lists the features, each joining at `at` seconds, as soon as
 * the one before it has finished moving.
 */
export const BATTERIES: Line = { text: "Batteries included", seconds: 8.5 };
export const FEATURES = {
  multiplayer: {
    text: "Live collaboration",
    at: 0.6,
  },
  ai: { text: "AI integration - write and check the model for you", at: 1.9 },
  scripts: {
    text: "Extensibility - JavaScript-based automation and validation",
    at: 3.75,
  },
  dark: { text: "And we have Dark Mode", at: 4.85 },
} satisfies Record<string, { text: string; at: number }>;
export const PROMPT = "model a system from this spec: ";
/** The file that goes to the model with the prompt. */
export const ATTACHMENT = "@attachment.pdf";

export const APPLICATION: (Shot | Line)[] = [
  SHOTS[0]!,
  CODE,
  ...SHOTS.slice(1),
];
export const APPLICATION_FRAMES = [...APPLICATION, BATTERIES].reduce(
  (sum, part) => sum + framesOf(part.seconds),
  0,
);

export const ENDING_FRAMES = framesOf(7);

// Let the app finish its 1.5 s view transition before sampling the camera.
export const REVEAL_START = captionFrames + framesOf(1.6);
export const REVEAL_FRAMES = framesOf(2);
export const OVERVIEW_FRAMES = REVEAL_START + REVEAL_FRAMES;

export interface CanvasTransform {
  x: number;
  y: number;
  scale: number;
}

/** Stage pixels -> diagram units -> editor pixels, then open to the full window. */
export function revealCrop(
  stage: CanvasTransform,
  editor: CanvasTransform,
  progress: number,
) {
  const ratio = editor.scale / stage.scale;
  const remaining = 1 - progress;
  return {
    x: (editor.x - stage.x * ratio) * remaining,
    y: (editor.y - stage.y * ratio) * remaining,
    width: CANVAS.width * ratio * remaining + SCREEN.width * progress,
    height: CANVAS.height * ratio * remaining + SCREEN.height * progress,
  };
}

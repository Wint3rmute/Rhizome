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

export const INTRO: Line[] = [
  {
    text: "Rhizome is a systems modeler. Let me tell you what that means.",
    seconds: 3.6,
  },
  {
    text: "Complex systems have a tendency to slip away from our grasp",
    seconds: 3,
  },
  {
    text: "Once they outgrow what one can fit in their head, it all just... melts away",
    seconds: 3.6,
  },
  {
    text: "We tried constraining the growth, the unending spreading of complexity in various ways",
    seconds: 3.8,
  },
  { text: "Some keep it all in wikis, second brains", seconds: 2.4 },
  {
    text: "Others create huge hierarchies of Word documents, Alexandrian libraries of information",
    seconds: 3.6,
  },
  {
    text: "Hell, I've even seen a guy trying to track all of it in an Excel sheet",
    seconds: 3.2,
  },
  {
    text: "Unfortunately, those approaches simply don't work, no matter how hard you try.",
    seconds: 3.4,
  },
  {
    text: "It's the innate nature of those text-based knowledge bases. They can't keep up with complex and constantly changing systems.",
    seconds: 4.8,
  },
  {
    text: "Small local changes never propagate upwards, they're never checked",
    seconds: 3.2,
  },
  {
    text: "..and after the outdated documentation outgrows the real state of things, you can't make architecture refactors, as you no longer know what's going on",
    seconds: 5.4,
  },
  { text: ">Just throw an LLM at it", seconds: 2 },
  {
    text: "Okay, but how will it know what's the ground truth about the system?",
    seconds: 4,
  },
  { text: "Better solutions exist!", seconds: 2 },
];

/** The line whose last words click into place. */
export const CLICK = {
  before: "Rhizome will make it all",
  clicked: "click together",
  seconds: 4,
};

export type Action =
  /** A swarm of small unlabeled boxes. */
  | "cloud"
  | "shake"
  | "verify"
  /** The swarm turns into the drone diagram. */
  | "derive"
  /** A change that verification finds fault with. */
  | "alert";

export interface Beat extends Line {
  /** Views of the drone example to glide to, or what the cloud does. */
  show: Action | { views: string[] };
}

export const OVERVIEW: Beat[] = [
  {
    text: "Let's take a step back, think of a system as a **verifiable model** instead of a collection of written documents",
    seconds: 5,
    show: "cloud",
  },
  {
    text: "Sure, it's hard to **see a system model**, it's kinda abstract...",
    seconds: 4,
    show: "shake",
  },
  {
    text: "A system model is a **formal description** of a system: its components and connections between them",
    seconds: 5.5,
    show: "verify",
  },
  {
    text: "From that model, you can **derive** views of the system",
    seconds: 6,
    show: "derive",
  },
  {
    text: "You can look into the system from multiple angles and levels of detail",
    seconds: 4.5,
    show: { views: ["flight-controller"] },
  },
  {
    text: "And when you change something inside the model, you can **verify** whether the rest of the model still holds up together",
    seconds: 7.5,
    show: "alert",
  },
  {
    text: "The defining characteristic of Rhizome is that changes can come top-down, from high-level architecture reworks...",
    seconds: 5.5,
    show: { views: ["mission"] },
  },
  {
    text: "..and also bottom-up, from low-level refinement and decomposition",
    seconds: 6,
    show: { views: ["drone", "power-paths"] },
  },
  {
    text: "Let's talk specifics!",
    seconds: 2.5,
    show: { views: ["power-paths"] },
  },
];

export const framesOf = (seconds: number): number => Math.round(seconds * FPS);

export const INTRO_FRAMES = [...INTRO, CLICK].reduce(
  (sum, line) => sum + framesOf(line.seconds),
  0,
);
export const OVERVIEW_FRAMES = OVERVIEW.reduce(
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
      { text: "component inspector", side: "right", at: 0.3 },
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

export const REVEAL_FRAMES = framesOf(OVERVIEW[OVERVIEW.length - 1]!.seconds);

export const REVEAL_START = OVERVIEW_FRAMES - REVEAL_FRAMES;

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

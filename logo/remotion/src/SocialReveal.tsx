import {
  AbsoluteFill,
  Composition,
  Img,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
  spring,
  Easing,
} from "remotion";

// Remotion version of logo/src/social-reveal.mjs (2560x1280, 30fps).
// Same staging, not a 1:1 match: the gradient fades in, the mark springs in
// large and centered with "Rhizome" rising letter by letter, the whole
// lockup docks to the upper left, the two app screenshots slide up from
// the bottom (back first, then front), and the tagline fades in below.

const W = 2560;
const H = 1280;

const DOCK_START = 105;
const DOCK_END = 130;
const BACK_START = 140;
const FRONT_START = 158;
const SLIDE_DUR = 20;
const TEXT_START = 180;
const TEXT_END = 200;

const Backdrop: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <>
      <Img
        src={staticFile("gradient.jpg")}
        style={{
          position: "absolute",
          width: W,
          height: H,
          objectFit: "cover",
          opacity: interpolate(frame, [0, 12], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
        }}
      />
      <div
        style={{
          position: "absolute",
          width: W,
          height: H,
          background:
            "linear-gradient(90deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.2) 45%, rgba(255,255,255,0) 70%)",
          opacity: interpolate(frame, [0, 12], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
        }}
      />
    </>
  );
};

const Mark: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <Img
      src={staticFile("molecule-ref.svg")}
      style={{
        width: 200,
        height: 200,
        opacity: interpolate(frame, [0, 20], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
        scale: String(
          spring({
            frame,
            fps,
            config: { damping: 120, stiffness: 160, mass: 0.8 },
          }),
        ),
      }}
    />
  );
};

const Letter: React.FC<{ char: string; index: number }> = ({ char, index }) => {
  const frame = useCurrentFrame();
  const start = 30 + index * 5;
  return (
    <span
      style={{
        display: "inline-block",
        opacity: interpolate(frame, [start, start + 18], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
        translate: interpolate(
          frame,
          [start, start + 18],
          ["0px 72px", "0px 0px"],
          {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
            easing: Easing.bezier(0.16, 1, 0.3, 1),
          },
        ),
      }}
    >
      {char}
    </span>
  );
};

const Title: React.FC = () => {
  const word = "Rhizome";
  return (
    <div
      style={{
        fontFamily: "Inter, system-ui, sans-serif",
        fontWeight: 700,
        fontSize: 170,
        lineHeight: 1,
        color: "#111",
        letterSpacing: "-0.02em",
        marginLeft: 60,
      }}
    >
      {word.split("").map((char, i) => (
        <Letter key={i} char={char} index={i} />
      ))}
    </div>
  );
};

const Lockup: React.FC = () => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [DOCK_START, DOCK_END], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.4, 0, 0.2, 1),
  });
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width: W,
        height: H,
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        scale: String(1 - 0.15 * p),
        translate: `${-736 * p}px ${-115 * p}px`,
      }}
    >
      <Mark />
      <Title />
    </div>
  );
};

const Shot: React.FC<{
  src: string;
  x: number;
  y: number;
  start: number;
}> = ({ src, x, y, start }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [start, start + SLIDE_DUR], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  return (
    <Img
      src={staticFile(src)}
      style={{
        position: "absolute",
        left: x,
        top: y + (H - y) * (1 - p),
        width: 1520,
        height: 855,
        borderRadius: 20,
        border: "2px solid rgba(0,0,0,0.08)",
        boxShadow:
          "0 4px 12px rgba(0,0,0,0.12), 0 48px 120px rgba(30,30,60,0.28)",
        opacity: p === 0 ? 0 : 1,
      }}
    />
  );
};

const Tagline: React.FC = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [TEXT_START, TEXT_END], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const rise = interpolate(frame, [TEXT_START, TEXT_END], ["0px 24px", "0px 0px"], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  return (
    <>
      <div
        style={{
          position: "absolute",
          left: 120,
          top: 600,
          width: 940,
          fontFamily: "Inter, system-ui, sans-serif",
          fontSize: 60,
          lineHeight: 1.25,
          fontWeight: 500,
          letterSpacing: "-0.4px",
          color: "#111",
          opacity,
          translate: rise,
        }}
      >
        System architecture,
        <br />
        modeled as code.
      </div>
      <div
        style={{
          position: "absolute",
          left: 120,
          top: 800,
          fontFamily: "Inter, system-ui, sans-serif",
          fontSize: 32,
          fontWeight: 400,
          color: "#3b3f45",
          opacity,
          translate: rise,
        }}
      >
        System models · Derived diagrams · Source of truth
      </div>
    </>
  );
};

export const SocialRevealCard: React.FC = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#fff" }}>
      <Backdrop />
      <Lockup />
      <Shot src="drone-overview.png" x={1200} y={96} start={BACK_START} />
      <Shot src="drone-main.png" x={1080} y={536} start={FRONT_START} />
      <Tagline />
    </AbsoluteFill>
  );
};

export const SocialRevealComposition = () => {
  return (
    <Composition
      id="SocialReveal"
      component={SocialRevealCard}
      durationInFrames={240}
      fps={30}
      width={W}
      height={H}
      defaultProps={{}}
    />
  );
};

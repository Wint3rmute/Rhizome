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

const DARK_BG = "#0A0A0A";
const MUTED = "#A1A1A1";

const Mark: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <Img
      src={staticFile("molecule-ref-white.svg")}
      style={{
        width: 160,
        height: 160,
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
          ["0px 36px", "0px 0px"],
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
        fontSize: 110,
        lineHeight: 1,
        color: "#fff",
        letterSpacing: "-0.02em",
        marginTop: 32,
      }}
    >
      {word.split("").map((char, i) => (
        <Letter key={i} char={char} index={i} />
      ))}
    </div>
  );
};

const Subtitle: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        fontFamily: "Inter, system-ui, sans-serif",
        fontSize: 30,
        color: MUTED,
        marginTop: 20,
        opacity: interpolate(frame, [110, 140], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
        translate: interpolate(frame, [110, 140], ["0px 16px", "0px 0px"], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.bezier(0.16, 1, 0.3, 1),
        }),
      }}
    >
      Code-first systems modeling
    </div>
  );
};

const SourceTag: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        position: "absolute",
        bottom: 48,
        fontFamily: "ui-monospace, monospace",
        fontSize: 20,
        color: MUTED,
        opacity: interpolate(frame, [160, 190], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
      }}
    >
      logo/remotion/public/molecule-ref-white.svg
    </div>
  );
};

export const RhizomeTitleCard: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill
      style={{
        backgroundColor: DARK_BG,
        alignItems: "center",
        justifyContent: "center",
        opacity: interpolate(frame, [0, 12], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
      }}
    >
      <Mark />
      <Title />
      <Subtitle />
      <SourceTag />
    </AbsoluteFill>
  );
};

export const RemotionVideoComposition = () => {
  return (
    <Composition
      id="RhizomeIntro"
      component={RhizomeTitleCard}
      durationInFrames={300}
      fps={30}
      width={1920}
      height={1080}
      defaultProps={{}}
    />
  );
};

// Keep the scaffold's export name working so `MyComp` renders still resolve.
export const MyComposition = RemotionVideoComposition;
export const MyComponent = RhizomeTitleCard;

import {
  AbsoluteFill,
  Composition,
  Img,
  staticFile,
  useCurrentFrame,
  interpolate,
  Easing,
} from "remotion";
import { Video } from "@remotion/media";

// The social-preview video, staged in Remotion (2560x1280, 30fps). The old
// headless-Chromium pipeline (social-reveal.mjs) is retired.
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

const CLIP_FADE_IN_END = 12;
const CLIP_FADE_OUT_START = 90;
const CLIP_FADE_OUT_END = 110;

// The real logo intro, replayed large and centered at 1.5x like the original
// reveal does. Its background is flat white, so a multiply blend drops it
// and the landing gradient shows through, while the black artwork stays.
const IntroClip: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Video
      src={staticFile("intro-light.mp4")}
      playbackRate={1.5}
      objectFit="cover"
      style={{
        position: "absolute",
        width: W,
        height: H,
        mixBlendMode: "multiply",
        opacity: interpolate(
          frame,
          [0, CLIP_FADE_IN_END, CLIP_FADE_OUT_START, CLIP_FADE_OUT_END],
          [0, 1, 1, 0],
          {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          },
        ),
      }}
    />
  );
};

// The committed lockup SVG, sized to the clip's settled end frame (measured
// 1504px wide on canvas) so the crossfade lands seamlessly.
const LockupArt: React.FC = () => {
  return (
    <Img
      src={staticFile("lockup-ref.svg")}
      style={{
        width: 1504,
      }}
    />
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
        alignItems: "center",
        justifyContent: "center",
        scale: String(1 - 0.468 * p),
        translate: `${-736 * p}px ${-155 * p}px`,
        // Hidden while the intro clip plays; fades in as the clip fades out,
        // like the original's crossfade from the sim to the lockup SVG.
        opacity: interpolate(frame, [CLIP_FADE_OUT_START, CLIP_FADE_OUT_END], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
      }}
    >
      <LockupArt />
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
      <IntroClip />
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

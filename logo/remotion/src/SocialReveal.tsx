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
import { HtmlInCanvasMotionBlur } from "@remotion/motion-blur";

// The social-preview video, staged in Remotion (2560x1280, 30fps). The old
// headless-Chromium pipeline (social-reveal.mjs) is retired.
// Same staging, not a 1:1 match: the gradient fades in, the mark grows in
// place and "Rhizome" rises letter by letter, the whole intro freezes on its
// settled end frame and docks to the upper left, the two app screenshots
// slide up from the bottom (back first, then front), and the tagline fades
// in below. No SVG crossfade: the clip's end frame already is the lockup.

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

// The real logo intro, replayed large and centered at 1.5x like the original
// reveal does. Its background is flat white, so a multiply blend drops it
// and the landing gradient shows through, while the black artwork stays.
// Past its 5 s runtime the clip freezes on the settled end frame — which
// already is the lockup — and docks with it to the upper left, so there is
// no SVG crossfade to mask a seam. The dock transform lives on the Video
// element itself: a transformed ancestor would open a new stacking context
// and trap the multiply blend inside it, leaving an opaque white box.
const IntroClip: React.FC = () => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [DOCK_START, DOCK_END], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.4, 0, 0.2, 1),
  });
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
        scale: String(1 - 0.468 * p),
        translate: `${-736 * p}px ${-155 * p}px`,
        opacity: interpolate(frame, [0, CLIP_FADE_IN_END], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }),
      }}
    />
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
  // Only DOM content goes under the blur: the intro <Video> cannot be
  // canvas-captured, and wrapping it blanks the whole card. The dock move
  // stays unblurred; the slide-ups and the tagline rise get the smear.
  return (
    <AbsoluteFill style={{ backgroundColor: "#fff" }}>
      <Backdrop />
      <IntroClip />
      <HtmlInCanvasMotionBlur width={W} height={H} samples={8} shutterAngle={180}>
        <Shot src="drone-inventory.png" x={1200} y={96} start={BACK_START} />
        <Shot src="drone-main.png" x={1080} y={536} start={FRONT_START} />
        <Tagline />
      </HtmlInCanvasMotionBlur>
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

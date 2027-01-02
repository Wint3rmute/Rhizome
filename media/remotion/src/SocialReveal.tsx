import {
  AbsoluteFill,
  Composition,
  Img,
  staticFile,
  useCurrentFrame,
  interpolate,
  Easing,
  useDelayRender,
} from "remotion";
import { Video } from "@remotion/media";
import "@fontsource-variable/inter/wght.css";
import { useEffect, useState } from "react";

// The social-preview video, staged in Remotion (2560x1280, 30fps). The old
// headless-Chromium pipeline (social-reveal.mjs) is retired.
// Same staging, not a 1:1 match: the gradient fades in, the mark grows in
// place and "Rhizome" rises letter by letter, the whole intro freezes on its
// settled end frame and docks to the upper left, the two app screenshots
// slide up from the bottom (back first, then front), and the motto fades
// in below. No SVG crossfade: the clip's end frame already is the lockup.

const W = 2560;
const H = 1280;

type SocialRevealProps = {
  background: string;
  backgroundPosition: string;
  backgroundBlur?: number;
  backgroundBrightness?: number;
  backgroundFlipX?: boolean;
  backgroundScrim?: "default" | "balanced-light" | "balanced-dark";
  foreground?: "dark" | "light";
};

const BACKGROUND_SCRIMS = {
  default:
    "linear-gradient(90deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.2) 45%, rgba(255,255,255,0) 70%)",
  // Keep the text side quiet without hiding the photo behind the screenshots.
  "balanced-light":
    "linear-gradient(90deg, rgba(255,255,255,0.8) 0%, rgba(255,255,255,0.66) 40%, rgba(255,255,255,0.3) 62%, rgba(255,255,255,0.05) 82%, rgba(255,255,255,0) 100%)",
  "balanced-dark":
    "linear-gradient(90deg, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.66) 40%, rgba(0,0,0,0.3) 62%, rgba(0,0,0,0.05) 82%, rgba(0,0,0,0) 100%)",
} as const;

const DOCK_START = 105;
const DOCK_END = 130;
const BACK_START = 140;
const FRONT_START = 158;
const SLIDE_DUR = 20;
const TEXT_START = 180;
const TEXT_END = 200;

const Backdrop: React.FC<
  Pick<
    SocialRevealProps,
    | "background"
    | "backgroundPosition"
    | "backgroundFlipX"
    | "backgroundBlur"
    | "backgroundBrightness"
    | "backgroundScrim"
  >
> = ({
  background,
  backgroundPosition,
  backgroundFlipX = false,
  backgroundBlur = 0,
  backgroundBrightness = 1,
  backgroundScrim = "default",
}) => {
  const frame = useCurrentFrame();
  const fade = interpolate(frame, [0, 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const transform = [
    ...(backgroundFlipX ? ["scaleX(-1)"] : []),
    ...(backgroundBlur > 0 ? ["scale(1.04)"] : []),
  ].join(" ");
  return (
    <>
      <Img
        src={staticFile(background)}
        style={{
          position: "absolute",
          width: W,
          height: H,
          objectFit: "cover",
          objectPosition: backgroundPosition,
          filter: `blur(${backgroundBlur}px) brightness(${backgroundBrightness})`,
          // Blur can expose transparent edges; overscan keeps the frame filled.
          transform: transform || undefined,
          opacity: fade,
        }}
      />
      <div
        style={{
          position: "absolute",
          width: W,
          height: H,
          background: BACKGROUND_SCRIMS[backgroundScrim],
          opacity: fade,
        }}
      />
    </>
  );
};

const CLIP_FADE_IN_END = 12;

// The real logo intro, replayed large and centered at 1.5x like the original
// reveal does. Its background is flat white, so a multiply blend drops it
// and the landing gradient shows through, while the black artwork stays.
// Light foregrounds invert the monochrome clip and use screen instead: the
// inverted black background disappears and the white artwork stays.
// Past its 5 s runtime the clip freezes on the settled end frame — which
// already is the lockup — and docks with it to the upper left, so there is
// no SVG crossfade to mask a seam. The dock transform lives on the Video
// element itself: a transformed ancestor would open a new stacking context
// and trap the blend inside it, leaving an opaque box.
const IntroClip: React.FC<Pick<SocialRevealProps, "foreground">> = ({
  foreground = "dark",
}) => {
  const frame = useCurrentFrame();
  const lightForeground = foreground === "light";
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
        mixBlendMode: lightForeground ? "screen" : "multiply",
        filter: lightForeground ? "invert(1)" : undefined,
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

const FOREGROUND_COLORS = {
  dark: { caption: "#111", motto: "#262626" },
  light: { caption: "#fff", motto: "#fff" },
} as const;

// Fade-and-rise shared by the text under the lockup.
const useTextIn = () => {
  const frame = useCurrentFrame();
  const opacity = interpolate(frame, [TEXT_START, TEXT_END], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const rise = interpolate(
    frame,
    [TEXT_START, TEXT_END],
    ["0px 24px", "0px 0px"],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.bezier(0.16, 1, 0.3, 1),
    },
  );
  return { opacity, rise };
};

// The two lines under the lockup span exactly its width: each font size makes
// the text about as wide as the lockup, and textLength spreads the last few
// pixels over the letter spacing. `x` and `textLength` allow for the blank
// side bearings of the outer glyphs. Inter is bundled so that the result doesn't
// depend on the fonts of the machine that renders it.
const FONT_FAMILY = "Inter Variable";

const useFont = () => {
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [handle] = useState(() => delayRender("Loading Inter"));
  useEffect(() => {
    Promise.all(
      [400, 700].map((weight) =>
        document.fonts.load(`${weight} 40px "${FONT_FAMILY}"`),
      ),
    )
      .then(() => continueRender(handle))
      .catch(cancelRender);
  }, [handle, continueRender, cancelRender]);
};

const FittedLine: React.FC<{
  x: number;
  textLength: number;
  baseline: number;
  fontSize: number;
  fontWeight: number;
  color: string;
  children: string;
}> = ({ x, textLength, baseline, fontSize, fontWeight, color, children }) => {
  const { opacity, rise } = useTextIn();
  return (
    <svg
      width={W}
      height={H}
      style={{ position: "absolute", opacity, translate: rise }}
    >
      <text
        x={x}
        y={baseline}
        textLength={textLength}
        fontFamily={FONT_FAMILY}
        fontSize={fontSize}
        fontWeight={fontWeight}
        fill={color}
      >
        {children}
      </text>
    </svg>
  );
};

export const SocialRevealCard: React.FC<SocialRevealProps> = ({
  background,
  backgroundPosition,
  backgroundBlur,
  backgroundBrightness,
  backgroundFlipX,
  backgroundScrim,
  foreground = "dark",
}) => {
  useFont();
  return (
    <AbsoluteFill
      style={{ backgroundColor: foreground === "light" ? "#0d1117" : "#fff" }}
    >
      <Backdrop
        background={background}
        backgroundPosition={backgroundPosition}
        backgroundBlur={backgroundBlur}
        backgroundBrightness={backgroundBrightness}
        backgroundFlipX={backgroundFlipX}
        backgroundScrim={backgroundScrim}
      />
      <IntroClip foreground={foreground} />
      <Shot src="drone-inventory.png" x={1200} y={96} start={BACK_START} />
      <Shot src="drone-main.png" x={1080} y={536} start={FRONT_START} />
      <FittedLine
        x={140.5}
        textLength={805}
        baseline={655}
        fontSize={94}
        fontWeight={700}
        color={FOREGROUND_COLORS[foreground].caption}
      >
        Systems Modeler
      </FittedLine>
      <FittedLine
        x={142}
        textLength={805}
        baseline={735}
        fontSize={39.4}
        fontWeight={400}
        color={FOREGROUND_COLORS[foreground].motto}
      >
        One model. Every engineering perspective.
      </FittedLine>
    </AbsoluteFill>
  );
};

export const SOCIAL_PREVIEW_VARIANTS: {
  id: string;
  props: SocialRevealProps;
}[] = [
  {
    id: "fiber-light",
    props: {
      background: "social-backgrounds/fiber-optic-4373997.jpg",
      backgroundPosition: "center",
      backgroundBlur: 6,
      backgroundBrightness: 1.04,
      backgroundScrim: "balanced-light",
      foreground: "dark",
    },
  },
  {
    id: "fiber-dark",
    props: {
      background: "social-backgrounds/fiber-optic-4373997.jpg",
      backgroundPosition: "center",
      backgroundBlur: 6,
      backgroundBrightness: 0.78,
      backgroundScrim: "balanced-dark",
      foreground: "light",
    },
  },
  {
    id: "satellite-light",
    props: {
      background: "social-backgrounds/satellite-586056.jpg",
      backgroundPosition: "center",
      backgroundBlur: 6,
      backgroundBrightness: 1.04,
      backgroundFlipX: true,
      backgroundScrim: "balanced-light",
      foreground: "dark",
    },
  },
  {
    id: "satellite-dark",
    props: {
      background: "social-backgrounds/satellite-586056.jpg",
      backgroundPosition: "center",
      backgroundBlur: 6,
      backgroundBrightness: 0.78,
      backgroundFlipX: true,
      backgroundScrim: "balanced-dark",
      foreground: "light",
    },
  },
];

const DEFAULT_SOCIAL_REVEAL_PROPS: SocialRevealProps = {
  background: "gradient.jpg",
  backgroundPosition: "center",
  backgroundBlur: 0,
  backgroundBrightness: 1,
  backgroundFlipX: false,
  backgroundScrim: "default",
  foreground: "dark",
};

const SOCIAL_REVEAL_COMPOSITION = {
  component: SocialRevealCard,
  durationInFrames: 240,
  fps: 30,
  width: W,
  height: H,
};

export const SocialRevealComposition = () => (
  <>
    <Composition
      id="SocialReveal"
      {...SOCIAL_REVEAL_COMPOSITION}
      defaultProps={DEFAULT_SOCIAL_REVEAL_PROPS}
    />
    {SOCIAL_PREVIEW_VARIANTS.map(({ id, props }) => (
      <Composition
        key={id}
        id={`SocialReveal-${id}`}
        {...SOCIAL_REVEAL_COMPOSITION}
        defaultProps={props}
      />
    ))}
  </>
);

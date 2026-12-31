// The Application section: the code, the app's screens (filmed by
// media/launch/screens.mjs) and the features that come with it.
import "@fontsource-variable/jetbrains-mono/wght.css";
import {
  Bot,
  Check,
  Cog,
  File,
  Moon,
  Paperclip,
  Sun,
  User,
} from "lucide-react";
import {
  AbsoluteFill,
  Easing,
  Img,
  Series,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
} from "remotion";
import tokens from "../../../../design/tokens.json";
import drone from "../../../../examples/drone/main.hcl";
import { VARIANTS } from "../intro/sim";
import {
  ATTACHMENT,
  BATTERIES,
  CODE,
  FEATURES,
  FPS,
  PROMPT,
  SCREEN,
  APPLICATION,
  type Callout,
  type Line,
  type Shot,
  framesOf,
} from "./script";
import { FONT, Slide, clamp, marked, textStyle } from "./text";

const { colors } = tokens;
const MONO = "'JetBrains Mono Variable', ui-monospace, monospace";
export const LIFT =
  "0 30px 80px rgba(13,13,13,0.14), 0 4px 16px rgba(13,13,13,0.08)";

const Heading: React.FC<{ line: Line; size?: number }> = ({
  line,
  size = 56,
}) => (
  <div
    style={{
      position: "absolute",
      top: 30,
      left: 160,
      right: 160,
      height: 190,
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
    }}
  >
    <Slide frames={framesOf(line.seconds)}>
      <div style={{ ...textStyle, fontSize: size }}>{marked(line.text)}</div>
    </Slide>
  </div>
);

/** Fades its contents in at the start of a part, and out at its end. */
const useFade = (frames: number, revealed = false): number => {
  const frame = useCurrentFrame();
  if (revealed && frame < 18) return 1;
  return interpolate(frame, [0, 18, frames - 10, frames], [0, 1, 1, 0], {
    ...clamp,
    easing: Easing.inOut(Easing.quad),
  });
};

/** A slab that floats and slowly turns about its vertical axis. */
const Slab: React.FC<{
  frames: number;
  width: number;
  height: number;
  top: number;
  revealed?: boolean;
  children: React.ReactNode;
}> = ({ frames, width, height, top, children, revealed }) => {
  const frame = useCurrentFrame();
  const opacity = useFade(frames, revealed);
  const turn = interpolate(frame, [0, frames], [-7, 7], clamp);
  return (
    <div
      style={{
        position: "absolute",
        left: (1920 - width) / 2,
        top,
        width,
        height,
        opacity,
        transform: `perspective(2600px) rotateY(${turn}deg)`,
        boxShadow: LIFT,
      }}
    >
      {children}
    </div>
  );
};

// The lines of the drone example that scroll by.
const FROM = drone.indexOf('component "battery"');
const LINES = drone.slice(FROM).split("\n").slice(0, 75);
const COMMENT = /^\s*#/;
const TOKEN = /("[^"]*"|\b\d+(?:\.\d+)?\b)/;

const CodeWindow: React.FC = () => {
  const frame = useCurrentFrame();
  const frames = framesOf(CODE.seconds);
  return (
    <Slab frames={frames} width={1100} height={700} top={270}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          overflow: "hidden",
          background: colors.surface.light,
          border: `1px solid ${colors.line.light}`,
          fontFamily: MONO,
          fontSize: 28,
          lineHeight: "44px",
          color: colors.ink.light,
          whiteSpace: "pre",
        }}
      >
        <div style={{ padding: "24px 40px", translate: `0 ${-frame * 5}px` }}>
          {LINES.map((line, i) => (
            <div key={i} style={{ height: 44 }}>
              {COMMENT.test(line)
                ? line
                : line.split(TOKEN).map((part, j) =>
                    j % 2 ? (
                      <span
                        key={j}
                        style={{
                          color: part.startsWith('"')
                            ? colors["syntax-string"].light
                            : colors["syntax-number"].light,
                        }}
                      >
                        {part}
                      </span>
                    ) : (
                      part
                    ),
                  )}
            </div>
          ))}
        </div>
      </div>
    </Slab>
  );
};

export const SCREEN_WIDTH = 1100;
const SCREEN_HEIGHT = (SCREEN_WIDTH * SCREEN.height) / SCREEN.width;
const ARROW = 70;

/**
 * A label beside the screen with an arrow up to its edge, in the same space,
 * so they turn together. Nothing covers the screen itself.
 */
const Note: React.FC<{ callout: Callout; delay: number }> = ({
  callout,
  delay,
}) => {
  const frame = useCurrentFrame();
  const pop = spring({
    frame: frame - delay,
    fps: FPS,
    config: { damping: 14, stiffness: 200 },
  });
  const { side } = callout;
  const at: React.CSSProperties =
    side === "bottom"
      ? {
          left: callout.at * SCREEN_WIDTH,
          top: SCREEN_HEIGHT + 6,
          translate: "-50% 0",
          flexDirection: "column",
        }
      : {
          [side === "left" ? "right" : "left"]: SCREEN_WIDTH + 6,
          top: callout.at * SCREEN_HEIGHT,
          translate: "0 -50%",
          flexDirection: side === "left" ? "row-reverse" : "row",
        };
  const turn = { left: 0, right: 180, bottom: -90 }[side];
  return (
    <div
      style={{
        position: "absolute",
        display: "flex",
        alignItems: "center",
        gap: 6,
        scale: String(pop),
        opacity: pop,
        ...at,
      }}
    >
      {/* Points from the label to the screen. */}
      <div
        style={{
          width: ARROW,
          height: side === "bottom" ? ARROW : 24,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg
          width={ARROW}
          height={24}
          style={{ rotate: `${turn}deg`, flexShrink: 0 }}
        >
          <path
            d={`M2 12H${ARROW - 4}M${ARROW - 18} 3L${ARROW - 3} 12L${ARROW - 18} 21`}
            fill="none"
            stroke={colors.ink.light}
            strokeWidth={4}
          />
        </svg>
      </div>
      <div
        style={{
          width: "max-content",
          maxWidth: side === "bottom" ? 900 : 290,
          padding: "12px 20px",
          textWrap: "balance",
          textAlign: "center",
          background: colors.inverse.light,
          color: colors["inverse-ink"].light,
          fontFamily: FONT,
          fontSize: 28,
          fontWeight: 500,
          lineHeight: 1.3,
        }}
      >
        {callout.text}
      </div>
    </div>
  );
};

const Screen: React.FC<{ shot: Shot }> = ({ shot }) => {
  const frame = useCurrentFrame();
  return (
    <Slab
      frames={framesOf(shot.seconds)}
      width={SCREEN_WIDTH}
      height={SCREEN_HEIGHT}
      top={250}
      revealed={shot.name === "modeling"}
    >
      <Img
        src={staticFile(
          `launch/${shot.name}/${String(frame).padStart(5, "0")}.jpg`,
        )}
        style={{ width: "100%", height: "100%" }}
      />
      {shot.callouts.map((callout, i) => (
        <Note key={callout.text} callout={callout} delay={25 + i * 18} />
      ))}
    </Slab>
  );
};

const usePop = (delay: number): number =>
  spring({
    frame: useCurrentFrame() - delay,
    fps: FPS,
    config: { damping: 13, stiffness: 180 },
  });

const Pop: React.FC<{ delay: number; children: React.ReactNode }> = ({
  delay,
  children,
}) => <div style={{ scale: String(usePop(delay)) }}>{children}</div>;

type Theme = "light" | "dark";
type Feature = keyof typeof FEATURES;

/** Frames since the row of `name` joined the list. */
const useRowFrame = (name: Feature): number =>
  useCurrentFrame() - framesOf(FEATURES[name].at);

/** One entry of the list: its words, and what shows it off beside them. */
const Row: React.FC<{
  name: Feature;
  top: number;
  theme: Theme;
  children: React.ReactNode;
}> = ({ name, top, theme, children }) => {
  const frame = useRowFrame(name);
  const enter = interpolate(frame, [0, 14], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.cubic),
  });
  return frame < 0 ? null : (
    <div
      style={{
        position: "absolute",
        top,
        left: 150,
        right: 60,
        height: 190,
        display: "flex",
        alignItems: "center",
        opacity: enter,
        translate: `${120 * (1 - enter)}px 0`,
        color: colors.ink[theme],
      }}
    >
      <div
        style={{
          ...textStyle,
          width: 720,
          textAlign: "left",
          fontSize: 44,
          color: colors.ink[theme],
        }}
      >
        {FEATURES[name].text}
      </div>
      <div
        style={{
          flex: 1,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: 44,
        }}
      >
        {children}
      </div>
    </div>
  );
};

const Users: React.FC = () => {
  const start = framesOf(FEATURES.multiplayer.at);
  return [colors.blue, colors.teal, colors.violet, colors.amber].map(
    (color, i) => (
      <Pop key={color.light} delay={start + 8 + i * 6}>
        <User size={120} strokeWidth={1.4} color={color.light} />
      </Pop>
    ),
  );
};

/** The prompt as it is typed, with the file that goes along framed. */
const Prompt: React.FC<{ theme: Theme }> = ({ theme }) => {
  const typed = Math.max(0, Math.floor((useRowFrame("ai") - 12) * 1.1));
  const attached = typed > PROMPT.length;
  return (
    <>
      <Bot size={90} strokeWidth={1.4} />
      <div
        style={{
          width: 840,
          padding: "18px 26px",
          background: colors.sunken[theme],
          fontFamily: MONO,
          fontSize: 25,
          lineHeight: "54px",
        }}
      >
        {PROMPT.slice(0, typed)}
        {attached ? (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "0 14px",
              verticalAlign: "middle",
              border: `2px solid ${colors.accent[theme]}`,
              background: colors["accent-tint"][theme],
              color: colors.accent[theme],
              fontWeight: 600,
              lineHeight: "44px",
              whiteSpace: "nowrap",
            }}
          >
            <Paperclip size={24} />
            {ATTACHMENT.slice(0, typed - PROMPT.length)}
          </span>
        ) : null}
        <span style={{ color: colors.accent[theme] }}>▌</span>
      </div>
    </>
  );
};

/** Script files whose cogs spin briefly, then turn into check marks. */
const Scripts: React.FC<{ theme: Theme }> = ({ theme }) => {
  const frame = useRowFrame("scripts");
  const start = framesOf(FEATURES.scripts.at);
  return [0, 1, 2].map((i) => (
    <Pop key={i} delay={start + 4 + i * 4}>
      <div style={{ position: "relative", width: 150, height: 150 }}>
        <File size={150} strokeWidth={1} />
        <div
          style={{
            position: "absolute",
            top: 46,
            left: 46,
            fontFamily: MONO,
            fontWeight: 700,
            fontSize: 46,
          }}
        >
          JS
        </div>
        <div
          style={{
            position: "absolute",
            right: -12,
            bottom: -12,
            background: theme === "light" ? "#ffffff" : colors.bg.dark,
            borderRadius: "50%",
            padding: 6,
            lineHeight: 0,
          }}
        >
          {frame > 22 + i * 4 ? (
            <Check size={58} strokeWidth={3} color={colors.success[theme]} />
          ) : (
            <Cog
              size={58}
              strokeWidth={1.8}
              style={{ rotate: `${frame * 24}deg` }}
            />
          )}
        </div>
      </div>
    </Pop>
  ));
};

/** How far the sun has turned into the moon, 0 to 1. */
const useNight = (): number =>
  interpolate(useRowFrame("dark"), [16, 36], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.cubic),
  });

/** The list of features. Its last entry swaps every colour for the dark theme's. */
const Batteries: React.FC = () => {
  const night = useNight();
  const theme: Theme = night < 0.5 ? "light" : "dark";
  const frames = framesOf(BATTERIES.seconds);
  const Icon = night < 0.5 ? Sun : Moon;
  // The words fade out; the ground stays, so the dark one runs into the ending.
  const opacity = useFade(frames);
  return (
    <AbsoluteFill
      style={{ background: night < 0.5 ? "#ffffff" : VARIANTS.dark.bg }}
    >
      <AbsoluteFill style={{ opacity }}>
        <div
          style={{
            ...textStyle,
            position: "absolute",
            top: 70,
            left: 0,
            right: 0,
            fontSize: 92,
            color: colors.ink[theme],
          }}
        >
          {BATTERIES.text}
        </div>
        <Row name="multiplayer" top={230} theme={theme}>
          <Users />
        </Row>
        <Row name="ai" top={430} theme={theme}>
          <Prompt theme={theme} />
        </Row>
        <Row name="scripts" top={630} theme={theme}>
          <Scripts theme={theme} />
        </Row>
        <Row name="dark" top={830} theme={theme}>
          <div
            style={{
              lineHeight: 0,
              opacity: Math.abs(1 - 2 * night),
              rotate: `${180 * night - (night < 0.5 ? 0 : 180)}deg`,
            }}
          >
            <Icon size={140} strokeWidth={1.4} />
          </div>
        </Row>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const Application: React.FC = () => (
  <Series>
    {APPLICATION.map((part) => (
      <Series.Sequence
        key={part.text}
        durationInFrames={framesOf(part.seconds)}
      >
        <Heading line={part} size={part.text.length > 70 ? 48 : 56} />
        {"name" in part ? <Screen shot={part} /> : <CodeWindow />}
      </Series.Sequence>
    ))}
    <Series.Sequence durationInFrames={framesOf(BATTERIES.seconds)}>
      <Batteries />
    </Series.Sequence>
  </Series>
);

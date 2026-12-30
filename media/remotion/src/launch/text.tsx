// The type and motion that every part of the launch video shares.
import { Easing, interpolate, useCurrentFrame } from "remotion";
import tokens from "../../../../design/tokens.json";

const { ink, accent } = tokens.colors;
export const FONT = "'Inter Variable', Inter, system-ui, sans-serif";

export const clamp = {
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
} as const;

export const ENTER = 12;
export const LEAVE = 8;

/** Slides in from the right, and out to the left at the end of its time. */
export const Slide: React.FC<{
  frames: number;
  children: React.ReactNode;
}> = ({ frames, children }) => {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, ENTER], [1, 0], {
    ...clamp,
    easing: Easing.out(Easing.cubic),
  });
  const leave = interpolate(frame, [frames - LEAVE, frames], [0, 1], {
    ...clamp,
    easing: Easing.in(Easing.cubic),
  });
  return (
    <div
      style={{
        opacity: (1 - enter) * (1 - leave),
        transform: `perspective(1600px) translateX(${260 * enter - 260 * leave}px) rotateY(${14 * enter - 14 * leave}deg)`,
      }}
    >
      {children}
    </div>
  );
};

export const textStyle: React.CSSProperties = {
  fontFamily: FONT,
  fontWeight: 600,
  letterSpacing: "-0.025em",
  lineHeight: 1.2,
  textAlign: "center",
  textWrap: "balance",
  color: ink.light,
};

/** `**words**` take the accent colour. Lines don't break at a hyphen. */
export const marked = (text: string): React.ReactNode =>
  text
    .replace(/(\w)-(\w)/g, "$1\u2011$2")
    .split("**")
    .map((part, i) =>
      i % 2 ? (
        <span key={i} style={{ color: accent.light }}>
          {part}
        </span>
      ) : (
        part
      ),
    );

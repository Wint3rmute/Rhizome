// The logo appears at the top, the motto below it, and all fades to black.
// It stays in the dark theme, which the Application section ends in.
import { AbsoluteFill, Freeze, interpolate, useCurrentFrame } from "remotion";
import { IntroCard } from "../intro/Intro";
import { VARIANTS } from "../intro/sim";
import { ENDING_FRAMES } from "./script";
import { clamp, textStyle } from "./text";

export const Ending: React.FC = () => {
  const frame = useCurrentFrame();
  // The logo intro runs at 60 frames a second and holds on its last one.
  const logo = Math.min(299, frame * 2);
  const motto = interpolate(frame, [105, 130], [0, 1], clamp);
  const black = interpolate(
    frame,
    [ENDING_FRAMES - 30, ENDING_FRAMES],
    [0, 1],
    clamp,
  );
  return (
    <AbsoluteFill style={{ backgroundColor: VARIANTS.dark.bg }}>
      <AbsoluteFill style={{ transform: "translateY(-150px) scale(1.2)" }}>
        <Freeze frame={logo}>
          <IntroCard variant="dark" />
        </Freeze>
      </AbsoluteFill>
      <div
        style={{
          ...textStyle,
          color: VARIANTS.dark.ink,
          position: "absolute",
          left: 0,
          right: 0,
          top: 610,
          fontSize: 68,
          whiteSpace: "pre",
          opacity: motto,
          translate: `0 ${40 * (1 - motto)}px`,
        }}
      >
        {"One model.\nEvery engineering perspective"}
      </div>
      <AbsoluteFill style={{ backgroundColor: "#000000", opacity: black }} />
    </AbsoluteFill>
  );
};

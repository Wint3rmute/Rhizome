// The product launch video (media/launch/README.md).
// Its diagrams and screens are the app itself, filmed beforehand into
// public/launch/ by media/launch/capture.mjs and screens.mjs.
import "@fontsource-variable/inter/wght.css";
import {
  AbsoluteFill,
  Composition,
  Easing,
  Img,
  Series,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
} from "remotion";
import tokens from "../../../../design/tokens.json";
import {
  ALERT_AT,
  CANVAS,
  FPS,
  APPLICATION_FRAMES,
  ENDING_FRAMES,
  OVERVIEW,
  OVERVIEW_FRAMES,
  framesOf,
} from "./script";
import { Slide, clamp, marked, textStyle } from "./text";
import { Application, LIFT } from "./Application";
import { Ending } from "./Ending";
const turnAt = (frame: number) => 3 * Math.sin(frame / (FPS * 3));
const stageWidth = 1700;

/** The captured canvas, as a slab that floats and slowly turns. */
const Canvas: React.FC = () => {
  const frame = useCurrentFrame();
  const appear = interpolate(frame, [0, 25], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.cubic),
  });
  const turn = turnAt(frame);
  const width = stageWidth;
  return (
    <Img
      src={staticFile(`launch/overview/${String(frame).padStart(5, "0")}.png`)}
      style={{
        position: "absolute",
        left: (1920 - width) / 2,
        top: 376,
        width,
        height: (width * CANVAS.height) / CANVAS.width,
        opacity:
          appear *
          interpolate(
            frame,
            [OVERVIEW_FRAMES - 12, OVERVIEW_FRAMES],
            [1, 0],
            clamp,
          ),
        transform: `perspective(2400px) translateY(${60 * (1 - appear)}px) rotateX(5deg) rotateY(${turn}deg)`,
        boxShadow: LIFT,
      }}
    />
  );
};

/** The app's diagnostics of the change, filmed by media/launch/capture.mjs. */
const Diagnostics: React.FC<{ frames: number }> = ({ frames }) => {
  const frame = useCurrentFrame();
  const from = Math.round(frames * ALERT_AT);
  const pop = spring({
    frame: frame - from,
    fps: FPS,
    config: { damping: 14, stiffness: 200 },
  });
  return frame < from ? null : (
    <Img
      src={staticFile("launch/diagnostics.png")}
      style={{
        position: "absolute",
        left: 90,
        top: 570,
        width: 700,
        scale: String(pop),
        opacity: Math.min(1, pop) * Math.min(1, (frames - frame) / 8),
        boxShadow: "0 24px 60px rgba(13,13,13,0.16)",
      }}
    />
  );
};

const Checklist: React.FC<{ items: string[] }> = ({ items }) => {
  const frame = useCurrentFrame();
  return (
    <div
      style={{
        display: "grid",
        gap: 6,
        marginTop: 14,
        fontSize: 48,
        fontWeight: 500,
        textAlign: "left",
        justifyContent: "center",
      }}
    >
      {items.map((item, i) => {
        const start = framesOf(1.3 + i * 1.8);
        const progress = interpolate(frame, [start, start + 10], [0, 1], clamp);
        return (
          <div
            key={item}
            style={{
              opacity: progress,
              transform: `translateX(${(1 - progress) * 32}px)`,
            }}
          >
            <span style={{ color: tokens.colors.accent.light }}>• </span>
            {item}
          </div>
        );
      })}
    </div>
  );
};

const Overview: React.FC = () => (
  <>
    <Canvas />
    <Series>
      {OVERVIEW.map((beat) => (
        <Series.Sequence
          key={beat.text}
          durationInFrames={framesOf(beat.seconds)}
        >
          <div
            style={{
              position: "absolute",
              top: 60,
              left: 160,
              right: 160,
              height: 260,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
            }}
          >
            <Slide frames={framesOf(beat.seconds)}>
              <div style={{ ...textStyle, fontSize: 60 }}>
                {marked(beat.text)}
                {beat.items && <Checklist items={beat.items} />}
              </div>
            </Slide>
          </div>
          {beat.show === "alert" ? (
            <Diagnostics frames={framesOf(beat.seconds)} />
          ) : null}
        </Series.Sequence>
      ))}
    </Series>
  </>
);

const Launch: React.FC = () => (
  <AbsoluteFill style={{ backgroundColor: "#ffffff" }}>
    <Series>
      <Series.Sequence durationInFrames={OVERVIEW_FRAMES}>
        <Overview />
      </Series.Sequence>
      <Series.Sequence durationInFrames={APPLICATION_FRAMES}>
        <Application />
      </Series.Sequence>
      <Series.Sequence durationInFrames={ENDING_FRAMES}>
        <Ending />
      </Series.Sequence>
    </Series>
  </AbsoluteFill>
);

export const LaunchComposition = () => (
  <Composition
    id="Launch"
    component={Launch}
    durationInFrames={OVERVIEW_FRAMES + APPLICATION_FRAMES + ENDING_FRAMES}
    fps={FPS}
    width={1920}
    height={1080}
  />
);

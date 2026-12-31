// The product launch video (media/launch/README.md).
// Its diagrams and screens are the app itself, filmed beforehand into
// public/launch/ by media/launch/capture.mjs and screens.mjs.
import { useState, useEffect } from "react";
import "@fontsource-variable/inter/wght.css";
import {
  AbsoluteFill,
  Composition,
  useDelayRender,
  Easing,
  Img,
  Sequence,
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
  REVEAL_FRAMES,
  REVEAL_START,
  SCREEN,
  revealCrop,
  type CanvasTransform,
  CLICK,
  FPS,
  INTRO,
  APPLICATION_FRAMES,
  ENDING_FRAMES,
  INTRO_FRAMES,
  OVERVIEW,
  OVERVIEW_FRAMES,
  framesOf,
} from "./script";
import { Slide, clamp, marked, textStyle } from "./text";
import { Application, LIFT, SCREEN_WIDTH } from "./Application";
import { Ending } from "./Ending";
import { FIELD, Field } from "./Field";

const { accent } = tokens.colors;

const ClickTogether: React.FC<{ frames: number }> = ({ frames }) => {
  const frame = useCurrentFrame();
  const snapAt = Math.round(FPS * 1.5);
  const snap = spring({
    frame: frame - snapAt,
    fps: FPS,
    config: { damping: 11, stiffness: 320, mass: 0.6 },
  });
  // The whole line takes the hit.
  const jolt = interpolate(
    frame,
    [snapAt + 4, snapAt + 7, snapAt + 12],
    [0, 7, 0],
    clamp,
  );
  return (
    <Slide frames={frames}>
      <div style={{ ...textStyle, fontSize: 92, translate: `0 ${jolt}px` }}>
        {CLICK.before}{" "}
        <span
          style={{
            display: "inline-block",
            color: accent.light,
            transform: `translateY(${-38 * (1 - snap)}px) rotate(${-7 * (1 - snap)}deg)`,
          }}
        >
          {CLICK.clicked}
        </span>
      </div>
    </Slide>
  );
};

/** Where a line of the intro stands: above the field while that is there. */
const Caption: React.FC<{ above: boolean; children: React.ReactNode }> = ({
  above,
  children,
}) => (
  <div
    style={{
      position: "absolute",
      top: above ? 90 : 0,
      height: above ? 360 : 1080,
      left: 200,
      right: 200,
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
    }}
  >
    {children}
  </div>
);

const Words: React.FC = () => (
  <Series>
    {INTRO.map((line, i) => (
      <Series.Sequence
        key={line.text}
        durationInFrames={framesOf(line.seconds)}
      >
        {/* The first line and the last stand alone, in the middle. */}
        <Caption above={i > 0 && i < INTRO.length - 1}>
          <Slide frames={framesOf(line.seconds)}>
            <div
              style={{
                ...textStyle,
                fontSize: line.text.length > 90 ? 68 : 84,
              }}
            >
              {marked(line.text)}
            </div>
          </Slide>
        </Caption>
      </Series.Sequence>
    ))}
    <Series.Sequence durationInFrames={framesOf(CLICK.seconds)}>
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center" }}>
        <ClickTogether frames={framesOf(CLICK.seconds)} />
      </AbsoluteFill>
    </Series.Sequence>
  </Series>
);

const Intro: React.FC = () => (
  <>
    <Sequence from={FIELD.from} durationInFrames={FIELD.to - FIELD.from}>
      <Field />
    </Sequence>
    <Words />
  </>
);

const camera = async (name: string): Promise<CanvasTransform> => {
  const response = await fetch(staticFile(`launch/${name}/camera.json`));
  if (!response.ok)
    throw new Error(`Missing ${name} capture. Run just launch-video.`);
  return response.json();
};

const turnAt = (frame: number) => 3 * Math.sin(frame / (FPS * 3));
const stageWidth = 1700;

const Reveal: React.FC<{ frame: number }> = ({ frame }) => {
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [cameras, setCameras] = useState<[CanvasTransform, CanvasTransform]>();
  useEffect(() => {
    const handle = delayRender();
    Promise.all([camera("overview"), camera("modeling")]).then((pair) => {
      setCameras(pair);
      continueRender(handle);
    }, cancelRender);
  }, [delayRender, continueRender, cancelRender]);
  if (!cameras) return null;
  const [stage, editor] = cameras;
  const t = interpolate(frame, [3, REVEAL_FRAMES - 4], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.cubic),
  });
  const mix = (a: number, b: number) => a + (b - a) * t;
  const start = revealCrop(stage, editor, 0);
  const crop = revealCrop(stage, editor, t);
  // Both shots have nearly the same height. Keep it steady as the
  // crop widens vertically so the diagram never dips below the frame.
  const height = mix(
    (stageWidth * CANVAS.height) / CANVAS.width,
    (SCREEN_WIDTH * SCREEN.height) / SCREEN.width,
  );
  const scale = height / crop.height;
  const width = crop.width * scale;
  // The two images share a coordinate system. Dissolve only the canvas
  // surface while the toolbars and sidebars enter from outside the crop.
  return (
    <div
      style={{
        position: "absolute",
        overflow: "hidden",
        background: "#fff",
        width,
        height,
        left: (1920 - width) / 2,
        top: mix(376, 250),
        transform: `perspective(${mix(2400, 2600)}px) rotateX(${mix(5, 0)}deg) rotateY(${mix(turnAt(REVEAL_START + frame), -7)}deg)`,
        boxShadow: LIFT,
      }}
    >
      <Img
        src={staticFile("launch/modeling/00000.jpg")}
        style={{
          position: "absolute",
          left: -crop.x * scale,
          top: -crop.y * scale,
          width: SCREEN.width * scale,
          height: SCREEN.height * scale,
        }}
      />
      <Img
        src={staticFile(
          `launch/overview/${String(REVEAL_START).padStart(5, "0")}.png`,
        )}
        style={{
          position: "absolute",
          left: (start.x - crop.x) * scale,
          top: (start.y - crop.y) * scale,
          width: start.width * scale,
          opacity: interpolate(t, [0, 0.25], [1, 0], clamp),
        }}
      />
    </div>
  );
};

/** The captured canvas, as a slab that floats and slowly turns. */
const Canvas: React.FC = () => {
  const frame = useCurrentFrame();
  const appear = interpolate(frame, [0, 25], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.cubic),
  });
  if (frame >= REVEAL_START) return <Reveal frame={frame - REVEAL_START} />;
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
        opacity: appear,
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
              top: beat === OVERVIEW[OVERVIEW.length - 1] ? 0 : 60,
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
      <Series.Sequence durationInFrames={INTRO_FRAMES}>
        <Intro />
      </Series.Sequence>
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
    durationInFrames={
      INTRO_FRAMES + OVERVIEW_FRAMES + APPLICATION_FRAMES + ENDING_FRAMES
    }
    fps={FPS}
    width={1920}
    height={1080}
  />
);

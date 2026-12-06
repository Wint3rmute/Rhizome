import {
  AbsoluteFill,
  Composition,
  Easing,
  Img,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  type CalculateMetadataFunction,
} from "remotion";
import { Video } from "@remotion/media";
import type { Box, Manifest } from "./manifest";
import {
  FPS,
  buildTimeline,
  center,
  type Point,
  type StepTiming,
} from "./timeline";

// A video tutorial rendered from a capture bundle recorded by
// media/tutorials/director.ts. Silent by design: narration is subtitles.
//
// Every step plays as: approach (the pre-action screenshot while a large
// synthetic cursor glides to the target and a ring marks it), dwell (the
// cursor rests on the target for a second, then clicks), the action (the session video, cut at the step's timestamps), and
// hold (the post-action screenshot, long enough to read the subtitle).
// `show` steps skip the action and point at the target with an arrow.

type Props = { capture: string; manifest?: Manifest };

const W = 1920;
const H = 1080;
const ACCENT = "#7c3aed";
const clamp = {
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
} as const;

const Screenshot: React.FC<{ src: string }> = ({ src }) => (
  <Img src={src} style={{ position: "absolute", width: W, height: H }} />
);

const Ring: React.FC<{ box: Box; appear: number }> = ({ box, appear }) => {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [appear, appear + 8], [0, 1], clamp);
  const pulse = 1 + 0.04 * Math.sin((frame / FPS) * Math.PI * 2);
  const pad = 10;
  return (
    <div
      style={{
        position: "absolute",
        left: box.x - pad,
        top: box.y - pad,
        width: box.width + pad * 2,
        height: box.height + pad * 2,
        borderRadius: 14,
        border: `4px solid ${ACCENT}`,
        boxShadow: `0 0 0 9999px rgba(15, 10, 30, ${0.25 * t})`,
        opacity: t,
        transform: `scale(${pulse})`,
      }}
    />
  );
};

/** An arrow from toward the frame centre to the box edge. */
const Arrow: React.FC<{ box: Box }> = ({ box }) => {
  const frame = useCurrentFrame();
  const tip = center(box);
  const dx = W / 2 - tip.x;
  const dy = H / 2 - tip.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  // Stop at the box edge (plus a gap), start 220px further out.
  const edge =
    Math.min(
      Math.abs(ux) > 1e-3 ? box.width / 2 / Math.abs(ux) : Infinity,
      Math.abs(uy) > 1e-3 ? box.height / 2 / Math.abs(uy) : Infinity,
    ) + 24;
  const bob = 8 * Math.sin((frame / FPS) * Math.PI * 2);
  const end = { x: tip.x + ux * (edge + bob), y: tip.y + uy * (edge + bob) };
  const start = { x: end.x + ux * 220, y: end.y + uy * 220 };
  const grow = interpolate(frame, [0, 10], [0, 1], {
    ...clamp,
    easing: Easing.out(Easing.cubic),
  });
  const s = {
    x: end.x + (start.x - end.x) * grow,
    y: end.y + (start.y - end.y) * grow,
  };
  const angle = Math.atan2(end.y - s.y, end.x - s.x);
  const head = 34;
  const wing = (a: number) =>
    `${end.x - head * Math.cos(angle + a)},${end.y - head * Math.sin(angle + a)}`;
  return (
    <svg width={W} height={H} style={{ position: "absolute", left: 0, top: 0 }}>
      <line
        x1={s.x}
        y1={s.y}
        x2={end.x}
        y2={end.y}
        stroke={ACCENT}
        strokeWidth={12}
        strokeLinecap="round"
      />
      <polygon
        points={`${end.x},${end.y} ${wing(0.5)} ${wing(-0.5)}`}
        fill={ACCENT}
        stroke={ACCENT}
        strokeWidth={6}
        strokeLinejoin="round"
      />
    </svg>
  );
};

/** A large synthetic pointer; it presses (shrinks) at `pressAt`. */
const Cursor: React.FC<{ at: Point; pressAt: number | null }> = ({
  at,
  pressAt,
}) => {
  const frame = useCurrentFrame();
  const pressed =
    pressAt === null
      ? 1
      : interpolate(
          frame,
          [pressAt, pressAt + 3, pressAt + 8],
          [1, 0.82, 1],
          clamp,
        );
  return (
    <svg
      width={64}
      height={64}
      viewBox="0 0 24 24"
      style={{
        position: "absolute",
        left: at.x - 6,
        top: at.y - 3,
        transform: `scale(${pressed})`,
        transformOrigin: "6px 3px",
        filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.35))",
      }}
    >
      <path
        d="M4 2 L4 19 L8.5 14.8 L11.6 21.5 L14.4 20.3 L11.4 13.7 L17.5 13.7 Z"
        fill="#111"
        stroke="#fff"
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
    </svg>
  );
};

const Ripple: React.FC<{ at: Point }> = ({ at }) => {
  const frame = useCurrentFrame();
  const r = interpolate(frame, [0, 16], [10, 70], {
    ...clamp,
    easing: Easing.out(Easing.quad),
  });
  return (
    <div
      style={{
        position: "absolute",
        left: at.x - r,
        top: at.y - r,
        width: r * 2,
        height: r * 2,
        borderRadius: "50%",
        border: `6px solid ${ACCENT}`,
        opacity: interpolate(frame, [0, 16], [0.9, 0], clamp),
      }}
    />
  );
};

const Subtitle: React.FC<{ text: string; top: boolean; duration: number }> = ({
  text,
  top,
  duration,
}) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(
    frame,
    [0, 6, duration - 6, duration],
    [0, 1, 1, 0],
    clamp,
  );
  return (
    <AbsoluteFill
      style={{
        justifyContent: top ? "flex-start" : "flex-end",
        alignItems: "center",
        padding: 64,
        opacity,
      }}
    >
      <div
        style={{
          maxWidth: 1400,
          padding: "18px 32px",
          borderRadius: 18,
          background: "rgba(17, 17, 24, 0.86)",
          color: "#fff",
          fontFamily: "Inter, system-ui, sans-serif",
          fontSize: 44,
          fontWeight: 600,
          lineHeight: 1.3,
          textAlign: "center",
        }}
      >
        {text}
      </div>
    </AbsoluteFill>
  );
};

const TitleCard: React.FC<{
  title: string;
  background: string;
  duration: number;
}> = ({ title, background, duration }) => {
  const frame = useCurrentFrame();
  const fade = interpolate(frame, [duration - 10, duration], [1, 0], clamp);
  return (
    <AbsoluteFill>
      <Screenshot src={background} />
      <AbsoluteFill
        style={{
          backdropFilter: "blur(12px)",
          background: "rgba(255,255,255,0.55)",
          justifyContent: "center",
          alignItems: "center",
          opacity: fade,
        }}
      >
        <div
          style={{
            fontFamily: "Inter, system-ui, sans-serif",
            fontSize: 84,
            fontWeight: 800,
            color: "#111118",
            transform: `translateY(${interpolate(frame, [0, 15], [20, 0], clamp)}px)`,
            opacity: interpolate(frame, [0, 15], [0, 1], clamp),
          }}
        >
          {title}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Step: React.FC<{
  timing: StepTiming;
  capture: string;
  video: string;
}> = ({ timing, capture, video }) => {
  const frame = useCurrentFrame();
  const { step, approach, dwell, clip, hold, duration } = timing;
  const file = (name: string) => staticFile(`${capture}/${name}`);
  const box = step.preBox ?? step.postBox;
  const acting = step.kind !== "show";
  const travel = interpolate(frame, [0, approach], [0, 1], {
    ...clamp,
    easing: Easing.inOut(Easing.cubic),
  });
  const at: Point = {
    x: timing.cursorFrom.x + (timing.cursorTo.x - timing.cursorFrom.x) * travel,
    y: timing.cursorFrom.y + (timing.cursorTo.y - timing.cursorFrom.y) * travel,
  };
  const actionAt = approach + dwell;
  // Keep the subtitle clear of the target.
  const subtitleTop = box !== null && center(box).y > H * 0.62;
  return (
    <AbsoluteFill style={{ background: "#fff" }}>
      <Sequence durationInFrames={actionAt} layout="none">
        <Screenshot src={file(step.pre)} />
        {box ? <Ring box={box} appear={Math.round(approach / 3)} /> : null}
      </Sequence>
      {acting ? (
        <Sequence from={actionAt} durationInFrames={clip} layout="none">
          <Video
            src={file(video)}
            muted
            trimBefore={Math.round((step.actionStartMs / 1000) * FPS)}
            style={{ position: "absolute", width: W, height: H }}
          />
        </Sequence>
      ) : null}
      <Sequence from={actionAt + clip} durationInFrames={hold} layout="none">
        <Screenshot src={file(step.post)} />
        {!acting && box ? (
          <>
            <Ring box={box} appear={0} />
            <Arrow box={box} />
          </>
        ) : null}
      </Sequence>
      {acting ? (
        <>
          <Sequence from={actionAt} durationInFrames={20} layout="none">
            <Ripple at={timing.cursorTo} />
          </Sequence>
          <Cursor at={at} pressAt={actionAt} />
        </>
      ) : null}
      <Subtitle text={step.say} top={subtitleTop} duration={duration} />
    </AbsoluteFill>
  );
};

const TutorialVideo: React.FC<Props> = ({ capture, manifest }) => {
  if (!manifest)
    throw new Error("manifest missing: calculateMetadata loads it");
  const timeline = buildTimeline(manifest);
  const first = manifest.steps[0];
  const last = manifest.steps[manifest.steps.length - 1];
  const lastTiming = timeline.steps[timeline.steps.length - 1];
  return (
    <AbsoluteFill style={{ background: "#fff" }}>
      {first ? (
        <Sequence durationInFrames={timeline.intro}>
          <TitleCard
            title={manifest.title}
            background={staticFile(`${capture}/${first.pre}`)}
            duration={timeline.intro}
          />
        </Sequence>
      ) : null}
      {timeline.steps.map((timing, i) => (
        <Sequence key={i} from={timing.from} durationInFrames={timing.duration}>
          <Step timing={timing} capture={capture} video={manifest.video} />
        </Sequence>
      ))}
      {last && lastTiming ? (
        <Sequence from={lastTiming.from + lastTiming.duration}>
          <Screenshot src={staticFile(`${capture}/${last.post}`)} />
        </Sequence>
      ) : null}
    </AbsoluteFill>
  );
};

const calculateMetadata: CalculateMetadataFunction<Props> = async ({
  props,
}) => {
  const res = await fetch(staticFile(`${props.capture}/manifest.json`));
  if (!res.ok)
    throw new Error(`no capture manifest under public/${props.capture}`);
  const manifest = (await res.json()) as Manifest;
  if (manifest.version !== 1) {
    throw new Error(`unsupported capture manifest version ${manifest.version}`);
  }
  return {
    durationInFrames: buildTimeline(manifest).durationInFrames,
    props: { ...props, manifest },
  };
};

export const TutorialComposition = () => (
  <Composition
    id="Tutorial"
    component={TutorialVideo}
    fps={FPS}
    width={W}
    height={H}
    durationInFrames={1}
    defaultProps={{ capture: "tutorial-captures/explore-example" } as Props}
    calculateMetadata={calculateMetadata}
  />
);

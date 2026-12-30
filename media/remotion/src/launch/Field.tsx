// The intro's picture of a system's documents drifting apart: dots that become
// wiki pages, Word and Excel files, go stale, and are read by a confused bot.
import "@fontsource-variable/jetbrains-mono/wght.css";
import { Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import tokens from "../../../../design/tokens.json";
import { INTRO, framesOf } from "./script";
import { clamp } from "./text";

const { colors } = tokens;
const MONO = "'JetBrains Mono Variable', ui-monospace, monospace";

const names = (list: string, extension = "") =>
  list.split(", ").map((name) => name + extension);
/** Twelve of each kind of document, in the order of `ICONS`. */
const NAMES = [
  names(
    "Overview, Interfaces, Architecture, Requirements, Validation, Conventions, Protocols, Design notes, Libraries, Deployment, Test plan, Operations",
  ),
  names(
    "SPEC_final, ICD_v3.1(11), Design_revB, SysReq_07, FMEA_draft, Spec_FINAL2, ICD_old, CONOPS_v9, API_copy, TestPlan_RC, Arch_2025, Review_v12",
    ".docx",
  ),
  names(
    "Budget_v7, Mass_revC, Power_2025, IO_map_new, Risks(2), BOM_final, Ports_v4, Issues_old, Matrix_v9, Tests_copy, Signals_v2, Pinout_rc",
    ".xlsx",
  ),
];
const ICONS = [null, "word-icon.png", "excel-icon.png"];

const DOTS = [
  colors.blue,
  colors.teal,
  colors.green,
  colors.amber,
  colors.red,
  colors.violet,
  colors.magenta,
];

/** The frame on which the intro's line `index` starts. */
const startOf = (index: number): number =>
  INTRO.slice(0, index).reduce((sum, line) => sum + framesOf(line.seconds), 0);

// What happens when, by the lines of the intro.
const TENDENCY = startOf(1);
const WIKIS = startOf(4);
const WORD = startOf(5);
const EXCEL = startOf(6);
const MIXED = startOf(8);
const LLM = startOf(11);
const BOT = startOf(12);
/** The field is there from its first line until the next idea. */
export const FIELD = { from: TENDENCY, to: startOf(13) };

/** 0 to 1, smoothly, over `duration` frames from `start`. */
const ease = (frame: number, start: number, duration: number): number => {
  const n = Math.min(1, Math.max(0, (frame - start) / duration));
  return n * n * (3 - 2 * n);
};
/** Grows past its size and settles. */
const pop = (frame: number): number =>
  interpolate(frame, [0, 6, 10, 14], [0, 1.14, 0.965, 1], clamp);

/** A wiki page, drawn small. */
const Wiki: React.FC = () => (
  <div
    style={{
      margin: "0 auto",
      textAlign: "left",
      width: 67,
      height: 78,
      boxSizing: "border-box",
      border: `2px solid ${colors["line-strong"].light}`,
      padding: 8,
      color: colors.accent.light,
      fontFamily: MONO,
      fontSize: 13,
      background: "#ffffff",
    }}
  >
    WIKI
    {[42, 46, 33, 37].map((width) => (
      <div
        key={width}
        style={{
          width,
          height: 3,
          marginTop: 7,
          background: colors.line.light,
        }}
      />
    ))}
  </div>
);

/** Document `j` of twelve on `f`: a dot first, then one file after another. */
const Item: React.FC<{ j: number; f: number }> = ({ j, f }) => {
  const column = Math.floor(j / 3);
  const row = ((j % 3) + (column % 2)) % 3;
  // How far the dots have left their line, and then lined up as files.
  const apart = Math.min(1, Math.max(0, (f - TENDENCY) / (WIKIS - TENDENCY)));
  const grid = ease(f, WIKIS, 30 + 2.5 * column);
  const drift = ease(f, WIKIS + 42, 30) * (1 - ease(f, LLM - 37, 37));
  const x =
    800 +
    ((j - 5.5) * 98 + 20 * Math.sin(j * 2.7) * apart) * (1 - grid) +
    grid * (column - 1.5) * 336 +
    drift * 12 * Math.sin(j + f * 0.031);
  const y =
    620 -
    82 * Math.sin(j * 4.32 + 0.25) * apart ** 1.25 * (1 - grid) +
    grid * (row - 1) * 137 +
    drift * 8 * Math.cos(f * 0.034 + j * 2);

  // Each change of shape: dot, wiki page, Word, Excel, then all of them mixed.
  const changes = [
    TENDENCY + Math.floor(j / 2),
    WIKIS + 20 + 2.5 * j,
    WORD + 4 + 2.5 * j,
    EXCEL + 4 + 2.5 * j,
    MIXED + 4 + 2.5 * j,
    FIELD.to,
  ];
  const phase = changes.filter((frame) => frame <= f).length - 1;
  if (phase < 0) return null;
  const kind = phase === 4 ? (column + row) % 3 : phase - 1;
  const scale = pop(f - changes[phase]!) * ease(changes[phase + 1]! - f, 0, 6);
  // The files go stale one by one, in no order.
  const stale = pop(
    f - MIXED - 49 - Math.floor((((j * 7) % 12) * (LLM - MIXED - 81)) / 11),
  );
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: `translate(-50%, -50%) scale(${scale})`,
        textAlign: "center",
      }}
    >
      {kind < 0 ? (
        <div
          style={{
            width: 25,
            height: 25,
            borderRadius: "50%",
            background: DOTS[(3 * j + 1) % DOTS.length]!.light,
          }}
        />
      ) : (
        <>
          {ICONS[kind] ? (
            <Img src={staticFile(ICONS[kind])} style={{ height: 83 }} />
          ) : (
            <Wiki />
          )}
          <div style={{ fontFamily: MONO, fontSize: 18, whiteSpace: "nowrap" }}>
            {NAMES[kind]![j]}
          </div>
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: 3,
              background: colors["warning-tint"].light,
              border: `2px solid ${colors["warning-solid"].light}`,
              padding: "2px 9px",
              color: colors.warning.light,
              fontFamily: MONO,
              fontSize: 17,
              scale: String(stale),
            }}
          >
            STALE
          </div>
        </>
      )}
    </div>
  );
};

/** A bot that crosses the files, stopping twice and a half to wonder. */
const Bot: React.FC<{ frame: number }> = ({ frame }) => {
  const stops = [0, 21, 36, 52, 67, 85, 101, 119];
  const x = interpolate(
    frame,
    stops,
    [80, 464, 464, 800, 800, 1136, 1136, 1536],
    clamp,
  );
  const y = interpolate(
    frame,
    stops,
    [562, 538, 538, 666, 666, 552, 552, 615],
    clamp,
  );
  // It wonders at each stop, most at the last.
  const wonder = [16, 47, 80].find((at) => frame >= at && frame < at + 21);
  const look =
    wonder === undefined ? 0 : Math.sin(((frame - wonder) * Math.PI) / 21);
  return (
    <div
      style={{
        position: "absolute",
        left: x - 52,
        top: y - 36,
        width: 104,
        height: 72,
        boxSizing: "border-box",
        border: `5px solid ${colors.ink.light}`,
        background: colors["accent-tint"].light,
        rotate: `${look * 10}deg`,
      }}
    >
      <div
        style={{
          position: "absolute",
          top: -33,
          left: 44,
          width: 7,
          height: 18,
          borderTop: `10px solid ${colors.accent.light}`,
          background: colors.ink.light,
        }}
      />
      {[17, 57].map((left) => (
        <div
          key={left}
          style={{
            position: "absolute",
            top: 23,
            left: left + look * 7,
            width: 15,
            height: 15,
            borderRadius: "50%",
            background: colors.accent.light,
          }}
        />
      ))}
      <div
        style={{
          position: "absolute",
          bottom: 99,
          left: 30,
          width: 56,
          textAlign: "center",
          color: colors.accent.light,
          fontSize: 56,
          fontWeight: 700,
          scale: String(look),
        }}
      >
        {wonder === 80 ? "??" : "?"}
      </div>
    </div>
  );
};

/** How much larger than drawn the picture is shown. */
const SCALE = 1.35;

/**
 * The whole picture, under the words of the intro. It is drawn around
 * (800, 620) and shown around (960, 730).
 */
export const Field: React.FC = () => {
  // The frame of the intro, in a sequence that starts with the first dot.
  const f = useCurrentFrame() + FIELD.from;
  const line = ease(f, TENDENCY, 16) * (1 - ease(f, WIKIS - 35, 30));
  return (
    <div
      style={{
        position: "absolute",
        left: 960 - 800 * SCALE,
        top: 730 - 620 * SCALE,
        width: 1600,
        height: 900,
        transformOrigin: "0 0",
        scale: String(SCALE),
        color: colors.ink.light,
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 228,
          top: 620,
          width: 1144,
          height: 2,
          background: colors.line.light,
          scale: `${line} 1`,
        }}
      />
      {NAMES[0]!.map((name, j) => (
        <Item key={name} j={j} f={f} />
      ))}
      {f >= BOT ? (
        <div style={{ opacity: ease(FIELD.to - f, 0, 8) }}>
          <Bot frame={f - BOT} />
        </div>
      ) : null}
    </div>
  );
};

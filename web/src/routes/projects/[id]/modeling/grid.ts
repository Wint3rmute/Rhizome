// Pure helpers describing the diagram's background grid as a chain of
// nested SVG patterns — one per "graduation" level (e.g. lines every 10,
// 100 and 1000 world units), each drawn more visibly than the last. Kept
// dependency-free (mirroring visuals.ts) so the graduation ladder is a
// single, unit-testable source of truth shared by the interactive canvas
// and any static/embed renderer.
//
// How the nesting works: every tile draws its level's lines through its
// *middle* (at `size / 2`), never on its edges. Every coarser pattern is a
// tile of its own size *filled* with the next-finest pattern, with its
// bolder lines drawn on top. A canvas <rect> fills with the coarsest
// pattern, so lines at every level stay aligned to world coordinates and
// pan/zoom for free with the SVG viewBox — no JS math needed.
//
// Why the middle: a pattern clips its content to the tile, so a stroke
// centred on a tile edge loses the half that falls outside. Lines drawn on
// the right/bottom edges came out half as wide as declared and shifted up
// and left of their world coordinate (by a quarter of the stroke), and the
// plus-marks lost half their thickness and read longer to the right and
// bottom than to the left and top. Node outlines, which are not clipped,
// then sat visibly below and to the right of the grid. Each tile is
// instead shifted back by half its size (the pattern's `x`/`y`), so its
// middle lines fall exactly on world multiples of its size and nothing a
// tile draws is clipped.
/** Spacing of the finest grid lines, in world (SVG) units. */
export const GRID_BASE_SPACING = 10;

/**
 * Length of one arm of the plus-marks drawn at the coarsest level's line
 * crossings, in world units: a 12-unit crosshair (Motifs README). Shown in
 * every theme, by the `.grid-plus` rule in app.css.
 */
export const GRID_PLUS_ARM = 6;

/** Visual style of one grid graduation level. */
export interface GridGraduation {
  /** Line spacing in world units; must be a multiple of `GRID_BASE_SPACING`. */
  multiple: number;
  /** SVG stroke width of this level's lines, in world units. */
  strokeWidth: number;
  /** Stroke opacity — coarser levels are more opaque than finer ones. */
  strokeOpacity: number;
  /** CSS color (e.g. `var(--grid-line)`); the renderer's fallback when unset. */
  stroke?: string | undefined;
}

// The tunable graduation ladder. Tweak the multiples (10/100/1000) or the
// per-level thickness/opacity/color here — nothing else depends on the
// specific values, only on the ordering (finest → coarsest) and on each
// multiple being a multiple of GRID_BASE_SPACING. Per-theme line color lives
// in app.css (`--grid-line`); this ladder only sets the shape.
export const GRID_GRADUATIONS: readonly GridGraduation[] = [
  // The design system's two-level grid (CanvasNode README): minor lines at
  // 45% of `grid-line`, major lines in `grid-line`.
  {
    multiple: 10,
    strokeWidth: 1,
    strokeOpacity: 0.45,
    stroke: "var(--grid-line)",
  },
  {
    multiple: 100,
    strokeWidth: 1,
    strokeOpacity: 1,
    stroke: "var(--grid-line)",
  },
  // Maybe add this later if users complain..
  // { multiple: 1000, strokeWidth: 2.0, strokeOpacity: 0.35 },
] as const;

/** A ready-to-render SVG `<pattern>` descriptor for one graduation level. */
export interface GridPatternDescriptor {
  /** Unique pattern id, e.g. `Grid-g100`. */
  id: string;
  /** Tile size in world units (= this level's multiple). */
  size: number;
  /**
   * The pattern's `x` and `y`, in the user space of whatever references it
   * (the canvas for the coarsest level, the next-coarser tile otherwise),
   * chosen so this level's lines land on world multiples of `size`.
   */
  offset: number;
  /** Where this level's lines run inside the tile, on both axes (`size / 2`). */
  linePosition: number;
  /** Stroke color for this level's edge lines, already converted to an SVG value. */
  stroke: string | undefined;
  strokeWidth: number;
  strokeOpacity: number;
  /** Id of the next-finest pattern filling this tile, or undefined for the finest level. */
  fill: string | undefined;
  /**
   * SVG path of the plus-marks at this level's line crossings, for the
   * coarsest level only (undefined otherwise). Renderers draw it with the
   * `grid-plus` class, which every theme shows (app.css).
   */
  plusMarks: string | undefined;
  /**
   * Stroke width of the plus-marks: the same as this level's lines, so a
   * crosshair is only darker than the grid line it sits on, never thicker.
   */
  plusStrokeWidth: number;
}

function plusMarksPath(center: number, arm: number): string {
  const c = String(center);
  const from = String(center - arm);
  const to = String(center + arm);
  // The tile's one crossing sits in its middle, so the whole cross is drawn
  // here, unclipped, with arms of equal length on every side.
  return `M${from} ${c}H${to}M${c} ${from}V${to}`;
}

// Returns the graduation patterns ordered finest → coarsest. The coarsest
// pattern (the last element) is the one a canvas rect should fill with;
// every other pattern is only referenced — via `fill` — by the next
// coarser one, forming a chain.
//
// Throws if a graduation's multiple isn't a multiple of `baseSpacing`:
// misaligned multiples would render a grid whose lines drift off the
// base grid, which is better caught loudly here (the ladder is a
// developer-tuned constant) than silently mis-rendered.
export function buildGraduatedGridPatterns(
  graduations: readonly GridGraduation[] = GRID_GRADUATIONS,
  baseSpacing: number = GRID_BASE_SPACING,
  idPrefix = "Grid",
): GridPatternDescriptor[] {
  const sorted = [...graduations]
    .filter((g) => g.multiple > 0)
    .sort((a, b) => a.multiple - b.multiple)
    .filter((g, i, arr) => i === 0 || g.multiple !== arr[i - 1]?.multiple);

  for (const g of sorted) {
    if (g.multiple % baseSpacing !== 0) {
      throw new RangeError(
        `grid graduation multiple ${String(
          g.multiple,
        )} is not a multiple of the base spacing ${String(baseSpacing)}`,
      );
    }
  }

  return sorted.map((g, i) => {
    const previous = sorted[i - 1];
    const next = sorted[i + 1];
    // A tile's origin must sit half a tile before a world multiple of its
    // size. The coarsest tile is placed on the canvas, in world units; a
    // finer one is placed inside the next-coarser tile, whose own origin is
    // already half of *its* size before a world multiple.
    const half = g.multiple / 2;
    const offset = (next === undefined ? 0 : next.multiple / 2) - half;
    return {
      id: `${idPrefix}-g${String(g.multiple)}`,
      size: g.multiple,
      offset,
      linePosition: half,
      stroke: g.stroke,
      strokeWidth: g.strokeWidth,
      strokeOpacity: g.strokeOpacity,
      fill:
        previous !== undefined
          ? `${idPrefix}-g${String(previous.multiple)}`
          : undefined,
      plusStrokeWidth: g.strokeWidth,
      plusMarks:
        i === sorted.length - 1
          ? plusMarksPath(half, GRID_PLUS_ARM)
          : undefined,
    };
  });
}

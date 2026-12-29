// Schema + projection for the diagram data persisted into the active
// project's VFS
// (web/src/routes/projects/[namespace]/[project]/modeling/ModelingPage.svelte's
// `checked`).
// Converts views to/from canonical HCL using rhizome-core's `serialize_views`
// and `parse_views` (backed by hcl-rs). rhizome-core owns parsing and view
// validation, so this module only projects `ViewDefinition` to/from the
// canvas shape.
import { type Dirent, type ProjectFs, VfsError } from "../../../../../vfs/fs";
import {
  type Annotation,
  type ConnectionLayout,
  type NodeLayout,
  parse_views,
  serialize_views,
  type ViewDefinition,
  type ViewFilterDefinition,
} from "../../../../../rhizome_wasm_wrapper";
import {
  type ConnectionSide,
  DEFAULT_FONT_SIZE,
  type FontSize,
  FONT_SIZES,
  type PortSpot,
  type TextAlign,
} from "./geometry";

// Re-export the canvas's alignment/side unions so persistence consumers share
// one definition (`geometry.ts` remains the source of truth).
export type { FontSize, TextAlign } from "./geometry";

export interface StoredConnection {
  hidden?: boolean | undefined;
}

// Position + size + style of a node, as stored in `checked`.
export interface StoredBox {
  x: number;
  y: number;
  width?: number | undefined;
  height?: number | undefined;
  textAlign?: TextAlign | undefined;
  /** Label size in this view; absent means "medium". */
  fontSize?: FontSize | undefined;
}

const TEXT_ALIGNS: readonly TextAlign[] = ["center", "top-center", "top-left"];
const CONNECTION_SIDES: readonly ConnectionSide[] = [
  "top",
  "bottom",
  "left",
  "right",
];

/** Narrows a raw HCL `text_align` string to the canvas's alignment union. */
function asTextAlign(value: string | undefined): TextAlign | undefined {
  if (value === undefined) return undefined;
  return TEXT_ALIGNS.find((align) => align === value);
}

/** Narrows a raw HCL `font_size` string to the canvas's size union. */
function asFontSize(value: string | undefined): FontSize | undefined {
  if (value === undefined) return undefined;
  return FONT_SIZES.find((size) => size === value);
}

/** Narrows a raw HCL connection-side string to the canvas's side union. */
function asConnectionSide(
  value: string | undefined,
): ConnectionSide | undefined {
  if (value === undefined) return undefined;
  return CONNECTION_SIDES.find((side) => side === value);
}

// Conventional location for diagram layout data inside a project's VFS.
export const VIEW_LAYOUT_DIR = "views";

// The persisted content of a single diagram: which system it shows, which
// components are placed on its canvas, connection routing overrides, and
// free-standing text annotations. `system` is immutable after creation — the
// Modeling UI never offers to change it, only the Code editor can (or delete
// + recreate). The editor's "remembered layout" for unchecked nodes is
// transient UI state and is deliberately not persisted (see `ModelingPage.svelte`).
export interface DiagramLayout {
  /** Label of the system this view shows. `""` means unlinked/legacy. */
  system?: string;
  checked: Record<string, StoredBox>;
  connections?: Record<string, StoredConnection>;
  /** Per-view port outline spots: component key → port label → outline spot.
   * Absent entries mean role defaults apply. Survives uncheck/re-check like
   * `savedLayout` (keyed separately so unplacing never prunes it). */
  ports?: Record<string, Record<string, PortSpot>>;
  /** Per-view shown ports: component key → labels of ports drawn even when
   * no connection in the view names them (e.g. a public-interface view).
   * Like `ports`, survives uncheck/re-check. */
  visiblePorts?: Record<string, string[]>;
  annotations?: Annotation[];
  /**
   * View-level attributes the canvas does not own, carried verbatim so a
   * load/save round trip through Modeling cannot drop them. Modeling renders
   * boxes and notes; `full_name`, `tags` and the selection `filter` belong to
   * the view block, and `SPEC.md` §2.10 promises the filter is "parsed and
   * round-tripped". Writing a layout back used to re-emit `full_name = ""`,
   * `tags = []` and an empty filter, so *opening* a view silently deleted them
   * — which is only visible once the file is real and git-tracked.
   */
  fullName?: string | undefined;
  tags?: string[] | undefined;
  filter?: ViewFilterDefinition | undefined;
}

export function emptyDiagramLayout(system = ""): DiagramLayout {
  return {
    system,
    checked: {},
    connections: {},
    ports: {},
    visiblePorts: {},
    annotations: [],
  };
}

/**
 * A layout placing only what the selection holds: the components in
 * `selectedKeys`, each at the box it already has, and the annotations in
 * `selectedNotes` at the position they already have.
 *
 * Positions are copied verbatim rather than re-centered: the selection is
 * already a picture, and moving it would mean the new view and the old one
 * disagree about where things are. Connections need no copying at all — edges
 * are drawn from the model wherever both of their endpoints are placed, so a
 * connection between two selected components comes along by itself.
 */
export function layoutFromSelection(
  system: string,
  checked: Record<string, StoredBox>,
  selectedKeys: Iterable<string>,
  selectedNotes: readonly Annotation[] = [],
  ports: Record<string, Record<string, PortSpot>> = {},
  visiblePorts: Record<string, string[]> = {},
): DiagramLayout {
  const layout = emptyDiagramLayout(system);
  for (const key of selectedKeys) {
    const box = checked[key];
    // A selected key with no box is not on the canvas, so it is not in the
    // picture either.
    if (box) layout.checked[key] = { ...box };
    // Port spots ride along with their component; a dragged port keeps its
    // outline position in the cut-out view.
    if (box && ports[key] !== undefined) {
      layout.ports ??= {};
      layout.ports[key] = { ...ports[key] };
    }
    if (box && visiblePorts[key] !== undefined) {
      layout.visiblePorts ??= {};
      layout.visiblePorts[key] = [...visiblePorts[key]];
    }
  }
  layout.annotations = selectedNotes.map((note) => ({ ...note }));
  return layout;
}

/**
 * Extracts a clean view name from a file path (e.g. "views/overview.hcl" -> "overview").
 */
export function viewNameFromPath(path: string): string {
  const filename = path.split("/").pop() ?? "diagram";
  return filename.replace(/\.(hcl|json)$/, "");
}

/**
 * The label of the view in `text` (its first `view` block), which Flow steps
 * name it by. Falls back to the name of the file at `path` when the text
 * does not parse.
 */
export function viewFileLabel(text: string, path: string): string {
  try {
    const label = parse_views(text)[0]?.label;
    if (label !== undefined) return label;
  } catch {
    // A broken view keeps the name of its file.
  }
  return viewNameFromPath(path);
}

/**
 * `text` with its view relabeled `label` (a renamed view file keeps the
 * label of its file name). `text` itself when it does not parse or is
 * already labeled so.
 */
export function relabelView(text: string, label: string): string {
  let views: ViewDefinition[];
  try {
    views = parse_views(text);
  } catch {
    return text;
  }
  if (views.every((view) => view.label === label)) return text;
  return serialize_views(views.map((view) => ({ ...view, label })));
}

/**
 * The path of a new view, relative to `views/`, for the name the user typed.
 *
 * `null` when the name cannot be one: blank, or a nested path. A name is one
 * path segment, since `prompt()` has no place to express nesting — that is the
 * Diagrams tree's `+ Folder`, and `NewViewModal` validates the same way.
 */
export function viewPathFromName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === "" || trimmed.includes("/")) return null;
  return trimmed.endsWith(".hcl") ? trimmed : `${trimmed}.hcl`;
}

/**
 * The view file that already has the name `path` would give a view, in any
 * folder: views are named by it, so two cannot share one. `renaming` is the
 * view being renamed, which keeps no claim to its own.
 */
export function viewWithName(
  entries: readonly Dirent[],
  path: string,
  renaming?: string,
): string | undefined {
  const name = viewNameFromPath(path);
  return entries.find(
    (entry) =>
      entry.isFile() &&
      entry.path.endsWith(".hcl") &&
      entry.path !== renaming &&
      viewNameFromPath(entry.path) === name,
  )?.path;
}

/**
 * Converts a DiagramLayout into a view as rhizome-core knows it.
 */
export function layoutToView(
  layout: DiagramLayout,
  viewName = "diagram",
  systemName = "",
): ViewDefinition {
  const nodes = Object.entries(layout.checked).map(([component, box]) => {
    const node: NodeLayout = {
      component,
      x: box.x,
      y: box.y,
    };
    if (box.width !== undefined) node.width = box.width;
    if (box.height !== undefined) node.height = box.height;
    if (box.textAlign !== undefined) node.text_align = box.textAlign;
    // The default size is never written, so a view keeps the shape it had
    // before font sizes existed until a label is actually resized.
    if (box.fontSize !== undefined && box.fontSize !== DEFAULT_FONT_SIZE) {
      node.font_size = box.fontSize;
    }
    // One `port` block per port with a pinned spot and/or shown in the view.
    const spots = layout.ports?.[component] ?? {};
    const shown = new Set(layout.visiblePorts?.[component] ?? []);
    const labels = [...new Set([...Object.keys(spots), ...shown])].sort(
      (a, b) => (a < b ? -1 : a > b ? 1 : 0),
    );
    const ports = labels.map((port) => {
      const spot = spots[port];
      return {
        port,
        ...(spot !== undefined ? { side: spot.side, offset: spot.offset } : {}),
        ...(shown.has(port) ? { visible: true } : {}),
      };
    });
    if (ports.length > 0) node.ports = ports;
    return node;
  });

  const connections = Object.entries(layout.connections ?? {})
    .filter(([, data]) => {
      // A stored entry with no hide flag carries no information — omitting
      // it keeps canonical HCL stable.
      return data.hidden === true;
    })
    .map(([connection, data]) => {
      const conn: ConnectionLayout = { connection };
      if (data.hidden === true) conn.hidden = true;
      return conn;
    });

  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- empty-string systems must fall through, ?? would keep "".
  const resolvedSystem = systemName || layout.system || "";
  // `full_name`/`tags`/`filter` come from the layout when it carries them —
  // i.e. when the file being rewritten already had them. New views carry
  // none, and the explicit empties below are what `serialize_views` then omits,
  // so a freshly created view is written without them, as before.
  return {
    label: viewName,
    full_name: layout.fullName ?? "",
    tags: layout.tags ?? [],
    system: resolvedSystem,
    filter: layout.filter ?? {
      include_tags: [],
      exclude_tags: [],
      components: [],
    },
    nodes,
    connections,
    annotations: (layout.annotations ?? []).map((a) => ({ ...a })),
  };
}

/**
 * Converts a DiagramLayout into a canonical HCL view block using rhizome-core's `serialize_views`.
 */
export function layoutToHcl(
  layout: DiagramLayout,
  viewName?: string,
  systemName?: string,
): string {
  return serialize_views([layoutToView(layout, viewName, systemName)]);
}

/**
 * Converts parsed ViewDefinition objects into a DiagramLayout.
 */
export function viewsToLayout(views: ViewDefinition[]): DiagramLayout {
  const checked: Record<string, StoredBox> = {};
  const connections: Record<string, StoredConnection> = {};
  const ports: Record<string, Record<string, PortSpot>> = {};
  const visiblePorts: Record<string, string[]> = {};
  const annotations: Annotation[] = [];
  const system = views[0]?.system ?? "";
  // Carried through verbatim from the first view: these are view-block
  // attributes, and the canvas has no say over them.
  const layout: DiagramLayout = {
    system,
    checked,
    connections,
    ports,
    visiblePorts,
    annotations,
  };
  if (views[0]?.full_name !== undefined) layout.fullName = views[0].full_name;
  if (views[0]?.tags !== undefined) layout.tags = views[0].tags;
  if (views[0]?.filter !== undefined) layout.filter = views[0].filter;

  // Of several nodes for one component, the last counts, at its own place in
  // the order, as in Rust (`ViewScope`).
  const nodes = new Map<string, NodeLayout>();
  for (const node of views.flatMap((view) => view.nodes ?? [])) {
    nodes.delete(node.component);
    nodes.set(node.component, node);
  }

  // The collections above are filled in place, so `layout` sees them grow.
  for (const node of nodes.values()) {
    // `parse_views` returns typed values, so no re-validation is needed.
    const box: StoredBox = { x: node.x, y: node.y };
    if (typeof node.width === "number") box.width = node.width;
    if (typeof node.height === "number") box.height = node.height;
    const textAlign = asTextAlign(node.text_align ?? undefined);
    if (textAlign !== undefined) box.textAlign = textAlign;
    const fontSize = asFontSize(node.font_size);
    if (fontSize !== undefined) box.fontSize = fontSize;
    checked[node.component] = box;
    for (const port of node.ports ?? []) {
      if (port.visible === true) {
        (visiblePorts[node.component] ??= []).push(port.port);
      }
      const side = asConnectionSide(port.side ?? undefined);
      if (side === undefined) continue;
      const offset =
        typeof port.offset === "number" && !Number.isNaN(port.offset)
          ? Math.min(1, Math.max(0, port.offset))
          : 0.5;
      (ports[node.component] ??= {})[port.port] = { side, offset };
    }
  }
  for (const view of views) {
    for (const conn of view.connections ?? []) {
      const entry: StoredConnection = {};
      if (conn.hidden === true) entry.hidden = true;
      if (entry.hidden === true) {
        connections[conn.connection] = entry;
      }
    }
    for (const ann of view.annotations ?? []) {
      // Normalize: scale 1 (the serde default for a missing scale) means the
      // annotation is at the default 100%; drop it so it round-trips as
      // absent, matching how layoutToHcl omits the default.
      const normalized = { ...ann };
      if (normalized.scale === 1) delete normalized.scale;
      annotations.push(normalized);
    }
  }

  return layout;
}

/** A view file: its text (`null` when there is no file) and what it places. */
export interface ViewFile {
  text: string | null;
  layout: DiagramLayout;
}

/**
 * Reads a view file from the project's VFS. A missing file is an empty view.
 *
 * @throws when the text does not parse. It is someone's work, so a caller
 * must not mistake it for an empty view and write over it.
 */
export async function readViewFile(
  fs: ProjectFs,
  path: string,
): Promise<ViewFile> {
  let text: string;
  try {
    text = await fs.readFile(path);
  } catch (error) {
    if (error instanceof VfsError && error.code === "ENOENT") {
      return { text: null, layout: emptyDiagramLayout() };
    }
    throw error;
  }
  return { text, layout: viewsToLayout(parse_views(text)) };
}

/**
 * The views of one file as one: the first view's attributes with every
 * view's boxes, connections and notes. Of several boxes for one component
 * the last counts, as Rust has it.
 */
export function oneView(views: readonly ViewDefinition[]): ViewDefinition {
  return {
    label: views[0]?.label ?? "",
    ...views[0],
    nodes: views.flatMap((view) => view.nodes ?? []),
    connections: views.flatMap((view) => view.connections ?? []),
    annotations: views.flatMap((view) => view.annotations ?? []),
  };
}

/**
 * The view in the file at `path`, empty when there is no file.
 *
 * @throws when the text does not parse.
 */
export async function readView(
  fs: ProjectFs,
  path: string,
): Promise<ViewDefinition> {
  try {
    return oneView(parse_views(await fs.readFile(path)));
  } catch (error) {
    if (error instanceof VfsError && error.code === "ENOENT") {
      return oneView([]);
    }
    throw error;
  }
}

/** What the view file at `path` places, see {@link readViewFile}. */
export async function readDiagramLayoutFile(
  fs: ProjectFs,
  path: string,
): Promise<DiagramLayout> {
  return (await readViewFile(fs, path)).layout;
}

/**
 * The text for the view file at `path` once it holds `layout`. While
 * `layout` places what `file` already does, that is the text the file has, so
 * its comments and its formatting stay until someone edits the view.
 */
export function viewFileText(
  file: ViewFile,
  layout: DiagramLayout,
  path: string,
  systemName: string,
): string | null {
  const name = viewNameFromPath(path);
  return layoutToHcl(layout, name) === layoutToHcl(file.layout, name)
    ? file.text
    : layoutToHcl(layout, name, systemName);
}

/** Writes a view file, and the directory it is in. */
export async function writeViewText(
  fs: ProjectFs,
  path: string,
  text: string,
): Promise<void> {
  const lastSlash = path.lastIndexOf("/");
  const dir = lastSlash !== -1 ? path.slice(0, lastSlash) : VIEW_LAYOUT_DIR;
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path, text);
}

/**
 * Writes a diagram layout file into the project's VFS formatted as canonical HCL.
 */
export async function writeDiagramLayoutFile(
  fs: ProjectFs,
  path: string,
  layout: DiagramLayout,
  systemName = "",
): Promise<void> {
  const text = layoutToHcl(layout, viewNameFromPath(path), systemName);
  await writeViewText(fs, path, text);
}

// Re-export so consumers/tests can parse canonical views HCL back.
export { type Annotation, parse_views };

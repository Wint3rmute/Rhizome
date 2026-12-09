// Lucide icons (lucide-static, ISC licence): the one icon set for the UI and
// for the icons users put on their model components (`icon = "<name>"`).
//
// Icons are line drawings on a 24-unit grid, drawn by `Icon.svelte` in
// `currentColor` with round caps and joins. Since 0.17.0 a model's `icon`
// takes a Lucide name only: Font Awesome names were migrated once (see the
// design system's `fa-to-lucide.json`) and are not aliased.

import iconNodes from "lucide-static/icon-nodes.json";
import iconTags from "lucide-static/tags.json";

/** One SVG element of an icon: its tag and attributes. */
export type IconElement = [tag: string, attrs: Record<string, string>];

export interface ResolvedIcon {
  /** The Lucide name. */
  name: string;
  /** The SVG elements to draw inside a `0 0 24 24` viewBox. */
  nodes: IconElement[];
}

const NODES = iconNodes as unknown as Record<string, IconElement[]>;
const TAGS = iconTags as Record<string, string[]>;

/** What a model icon with an unknown name is drawn as. */
export const UNKNOWN_ICON_NAME = "package";

/**
 * Lucide stroke widths (24-unit grid). `Icon.svelte` defaults to
 * `ICON_STROKE_UI`; use `ICON_STROKE_EMPHASIS` for small solid marks
 * (buttons, status blocks, toasts, navbar cells) and `ICON_STROKE_FINE`
 * for large thin icons (canvas components, empty states, landing cards).
 */
export const ICON_STROKE_UI = 2;
export const ICON_STROKE_EMPHASIS = 2.5;
export const ICON_STROKE_FINE = 1.5;

/** Every Lucide icon name, sorted. */
export const ALL_ICON_NAMES: string[] = Object.keys(NODES).sort();

// One ResolvedIcon per name. Diagram nodes resolve their icon on every
// render, and transitions render every frame: handing <Icon> the same object
// lets Svelte skip re-spreading every SVG element's attributes each frame.
// Bounded by the Lucide set, so it never needs evicting.
const RESOLVED = new Map<string, ResolvedIcon>();

/** The icon called `name` (trimmed), or `null` when there is none. */
export function resolveIcon(name?: string | null): ResolvedIcon | null {
  const key = name?.trim();
  if (!key) return null;
  const cached = RESOLVED.get(key);
  if (cached) return cached;
  const nodes = NODES[key];
  if (!nodes) return null;
  const icon = { name: key, nodes };
  RESOLVED.set(key, icon);
  return icon;
}

/** Resolves `name`, which must exist: for the UI's own icons (throws otherwise). */
export function builtin(name: string): ResolvedIcon {
  const icon = resolveIcon(name);
  if (!icon) throw new Error(`missing Lucide icon "${name}"`);
  return icon;
}

/**
 * A model component's icon. A name Lucide doesn't know draws the `package`
 * placeholder, with `known: false` so the inspector can mark the field.
 * `null` when the component has no icon.
 */
export function resolveModelIcon(
  name?: string | null,
): { icon: ResolvedIcon; known: boolean } | null {
  if (!name?.trim()) return null;
  const icon = resolveIcon(name);
  return icon
    ? { icon, known: true }
    : { icon: builtin(UNKNOWN_ICON_NAME), known: false };
}

// Built-in file-tree icons (the folder/file glyphs FileTree renders).
export const folderIcon = builtin("folder");
export const folderOpenIcon = builtin("folder-open");
export const fileCodeIcon = builtin("file-code");

/**
 * Icons for the picker: names containing `query` first, then icons whose
 * Lucide keywords (`tags.json`) contain it, each icon once, up to `limit`.
 */
export function searchIcons(
  query?: string | null,
  limit = 8,
): { name: string; icon: ResolvedIcon }[] {
  const q = query?.toLowerCase().trim();
  if (!q) return [];

  const names: string[] = [];
  for (const name of ALL_ICON_NAMES) {
    if (names.length >= limit) break;
    if (name.includes(q)) names.push(name);
  }
  for (const name of ALL_ICON_NAMES) {
    if (names.length >= limit) break;
    if (name.includes(q)) continue;
    if (TAGS[name]?.some((tag) => tag.includes(q))) names.push(name);
  }
  return names.map((name) => ({ name, icon: builtin(name) }));
}

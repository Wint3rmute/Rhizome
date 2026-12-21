// The small pure helpers behind `PresenceAvatars.svelte`.
import type { ProjectViewer } from "../collab/projectLock.svelte";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The characters of `text` as a reader sees them (emoji stay whole). */
function letters(text: string): string[] {
  return Array.from(graphemes.segment(text), (part) => part.segment);
}

/** Up to two initials: the first letters of the first and last words. */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const first = letters(words[0] ?? "");
  const last = words.length > 1 ? letters(words.at(-1) ?? "") : [];
  const picked =
    last.length === 0 ? first.slice(0, 2) : [first[0] ?? "", last[0] ?? ""];
  return picked.join("").toUpperCase() || "?";
}

/** DaisyUI colour pairs avatars cycle through, picked by name. */
const COLORS = [
  "bg-primary text-primary-content",
  "bg-secondary text-secondary-content",
  "bg-accent text-accent-content",
  "bg-info text-info-content",
  "bg-success text-success-content",
  "bg-warning text-warning-content",
];

/** The same colour for the same name, everywhere. */
export function avatarColor(name: string): string {
  let hash = 0;
  for (const char of name)
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return COLORS[hash % COLORS.length] ?? COLORS[0] ?? "";
}

/** The avatar's tooltip: who, what they have open, and what they do. */
export function viewerTitle(viewer: ProjectViewer): string {
  const who = viewer.guest ? `${viewer.name} (guest)` : viewer.name;
  const parts = [who, viewer.view ?? "Viewing"];
  if (viewer.holding) parts.push("editing");
  else if (viewer.hidden) parts.push("away");
  return parts.join(" · ");
}

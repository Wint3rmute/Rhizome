// The palette's Connections section: the project's connections, each opening
// its breakdown. The same connections, in the same order, as the list on the
// Connections page.
import type { ConnectionRef } from "../actionLog";
import type { PaletteItem } from "../components/palette/commandPalette";
import { resolveIcon } from "../iconHelper";
import {
  connectionRows,
  type Entry,
} from "../routes/projects/[namespace]/[project]/connections/breakdown";

export const CONNECTIONS_GROUP = "Connections";

export function connectionItems(
  index: readonly Entry[],
  onOpen: (ref: ConnectionRef, scoped: boolean) => void,
): PaletteItem[] {
  return connectionRows(index).map<PaletteItem>(({ entry, ends, scoped }) => ({
    id: `connection:${String(entry.id)}`,
    // Reads as the page and Inventory rows do ("Go to Overview").
    label: `Go to connection ${entry.ref.label}`,
    // The scope only where the name alone does not tell two rows apart.
    detail: scoped ? `${entry.ref.scopePath} · ${ends}` : ends,
    icon: resolveIcon("network"),
    // Not the ends: a search for a connection's name would then rank every
    // connection of a component with that name above it.
    hint: [entry.full_name, entry.protocol].filter(Boolean).join(" "),
    group: CONNECTIONS_GROUP,
    action: () => {
      onOpen(entry.ref, scoped);
    },
  }));
}

import type { ViewConnection } from "rhizome";

/**
 * The connection named `label` that the open view shows. The selection is
 * kept by name, and names are unique within a system (E001) but not across
 * systems, so a connection whose endpoints are in the view's system wins over
 * another system's connection of the same name. Falls back to the first one
 * with that name (e.g. a view with no system bound).
 */
export function findViewConnection<
  C extends { label: string; from: number; to: number },
>(
  connections: readonly C[],
  label: string | null,
  inSystem: (index: number) => boolean,
): C | undefined {
  if (label === null || label === "") return undefined;
  const named = connections.filter((conn) => conn.label === label);
  return (
    named.find((conn) => inSystem(conn.from) && inSystem(conn.to)) ?? named[0]
  );
}

/** What the sidebar says about the connections of one name. */
export interface ConnectionRow {
  label: string;
  /** Checked: at least one of them is on the canvas. */
  shown: boolean;
  /** At least one ends at a component around the one that it names. */
  projected: boolean;
  /** The view cannot show any of them, hidden or not. */
  omitted: boolean;
}

/**
 * The sidebar's rows, sorted by name. Each instance of a component has its own
 * copy of the connections inside it. They share a name, and are hidden and
 * listed as one.
 */
export function connectionRows(
  connections: readonly ViewConnection[],
): ConnectionRow[] {
  const rows = new Map<string, ConnectionRow>();
  for (const { label, projection, hidden } of connections) {
    const row = rows.get(label) ?? {
      label,
      shown: false,
      projected: false,
      omitted: true,
    };
    rows.set(label, row);
    if (projection === "omitted") continue;
    row.omitted = false;
    if (projection === "projected") row.projected = true;
    if (!hidden) row.shown = true;
  }
  return [...rows.values()].sort((a, b) =>
    a.label < b.label ? -1 : a.label > b.label ? 1 : 0,
  );
}

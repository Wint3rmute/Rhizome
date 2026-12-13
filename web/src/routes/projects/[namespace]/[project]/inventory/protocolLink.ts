// Hrefs into the Inventory, shared by the protocol pane, the connection
// inspector's "Edit protocol" link and any other page that points at a
// protocol. A protocol is addressed by query parameter rather than by path, so
// its label can never be mistaken for a component or system label.
import { projectParams } from "../../../../../vfs/projectId";
import { resolve } from "$app/paths";
import type { ResolvedPathname } from "$app/types";
import { protocolInventoryQuery } from "./inventory";

/** The Inventory entity page for `label`, a component or a system. */
export function inventoryEntityHref(
  projectId: string | null,
  label: string,
): ResolvedPathname {
  return resolve("/projects/[namespace]/[project]/inventory/[...label]", {
    ...projectParams(projectId ?? ""),
    label,
  });
}

/** The Inventory's Protocols tab, with `label` open when given. */
export function inventoryProtocolHref(
  projectId: string | null,
  label: string | null,
): ResolvedPathname {
  const base = resolve("/projects/[namespace]/[project]/inventory/[...label]", {
    ...projectParams(projectId ?? ""),
    label: "",
  });
  return `${base}${protocolInventoryQuery(label)}` as ResolvedPathname;
}

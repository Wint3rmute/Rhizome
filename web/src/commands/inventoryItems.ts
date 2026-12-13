// The palette's Inventory section: the project's own definitions and
// systems, addressed by the label Inventory's route takes.
//
// Only definitions and systems: instances are never offered (an instance is
// drawn under its usage-site label but addressed by its `source`, so a row
// for one would navigate and then silently open a *different* entity).
// Systems became offerable once Inventory learned to open them — it matches
// `/inventory/<label>` against both lists and switches to the tab holding
// the match, so a system row lands exactly where it says.
import type { PaletteItem } from "../components/palette/commandPalette";
import type { RawModelPayload } from "../modelView";

export const INVENTORY_GROUP = "Inventory";

export interface InventoryEntity {
  label: string;
  fullName: string;
  tags: string[];
  /** Whether the row addresses a component definition or a system. */
  kind: "component" | "system";
  /**
   * The entity's own icon name off the model, `""` when it has none. The
   * name and not drawn geometry: drawing it is ComponentIcon's job (see the
   * row builder), and keeping the extraction faithful to the model is what
   * lets it be tested without an icon set in scope.
   */
  icon: string;
  /** The entity's model colour (`"blue"`, …), `""` when it has none. */
  color: string;
}

/** The model's top-level definitions followed by its systems, in model order. */
export function inventoryEntities(
  raw: RawModelPayload | undefined,
): InventoryEntity[] {
  const components = raw?.components ?? [];
  const entities: InventoryEntity[] = [];
  for (const index of raw?.definitions ?? []) {
    const component = components[index];
    if (component === undefined) continue;
    entities.push({
      label: component.label,
      fullName: component.full_name ?? "",
      // Copied, so a row can never write back into the compiled model.
      tags: [...(component.tags ?? [])],
      kind: "component",
      icon: component.icon ?? "",
      color: component.color ?? "",
    });
  }
  // A system takes an icon but no colour (the schema has no `color` for
  // one), so its icon is drawn uncoloured, as its Inventory card draws it.
  for (const system of raw?.systems ?? []) {
    entities.push({
      label: system.label,
      fullName: system.full_name ?? "",
      tags: [...(system.tags ?? [])],
      kind: "system",
      icon: system.icon ?? "",
      color: "",
    });
  }
  return entities;
}

export function inventoryItems(
  entities: readonly InventoryEntity[],
  onOpen: (label: string) => void,
): PaletteItem[] {
  return entities.map<PaletteItem>((entity) => ({
    id: `inventory:${entity.label}`,
    // "Go to component <name>" / "Go to system <name>", matching how the
    // command rows read ("Go to Overview"). The section heading already says which list this is; the
    // row says what choosing it does, and a row that is only a bare noun
    // gives the reader nothing to do with it.
    //
    // The drawn label is *not* the addressable name — Inventory's route
    // matches the bare label, so `action` still hands that back and the id
    // stays it too. Searching is unaffected: the name is still inside the
    // label, just further along it.
    label: `Go to ${entity.kind} ${entity.label}`,
    // The full name reads as the row's subtitle; an empty one is left out
    // rather than drawn blank. Spread rather than assigned, because
    // `exactOptionalPropertyTypes` distinguishes "absent" from "undefined".
    ...(entity.fullName === "" ? {} : { detail: entity.fullName }),
    // The entity's own icon in its model colour, in the slot the page
    // commands put their glyph — so a row reads as the same kind of row
    // whichever list it came from, the list can be scanned by shape and
    // colour as well as by name, and a component looks the way it does in
    // the tree and on its Inventory card.
    //
    // Handed over as the model states it, for the shell to draw with
    // ComponentIcon. That includes the entities with nothing to draw: one
    // with no icon, or a name Lucide does not know (`icon` is a free-form
    // string, so a typo is a value the model legitimately holds), draws the
    // `package` placeholder its Inventory card shows, rather than an empty
    // slot.
    icon: { kind: "model", name: entity.icon, color: entity.color },
    // Searchable without being drawn: "stores" and "power" both find the
    // battery, which neither the label nor the subtitle guarantees. The
    // icon's *name* stays out of it — nobody types "battery-medium"
    // looking for the battery.
    hint: [entity.fullName, ...entity.tags].filter((t) => t !== "").join(" "),
    group: INVENTORY_GROUP,
    action: () => {
      onOpen(entity.label);
    },
  }));
}

// What the "Create New Component" modal hands to its caller: Modeling, which
// creates the definition and places it, and Inventory, which only adds the
// definition. The attributes travel as one object instead of a field list
// that the modal and each caller kept by hand: those lists are how the icon,
// color, border, font and full name set in the modal were lost on create.
import type { ComponentDefinitionOptions } from "../../../../../history/applyMutation";
import type { FontSize, TextAlign } from "./geometry";

export interface CreateComponentRequest {
  /** Name of the new definition, or of the new instance when reusing one. */
  label: string;
  /** Container the new instance is placed in. */
  parentKey: string;
  /** "Use Existing Component": the definition the new instance sources. */
  sourceLabel?: string;
  /** "New Component Definition": every attribute the new definition is
   * created with. Empty when reusing a definition. */
  definition: ComponentDefinitionOptions;
  /** Label alignment of the new node in the open view. */
  textAlign?: TextAlign;
  /** Label size of the new node in the open view; absent means medium. */
  fontSize?: FontSize;
  /** Where on the canvas the creation was started (a double-click). */
  position?: { x: number; y: number };
}

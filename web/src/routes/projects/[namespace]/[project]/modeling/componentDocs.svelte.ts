// The project's component documentation for a read-only diagram's hover
// popup (Modeling's viewer, the Flows page): loads `docs/` once per project
// and answers "what does the popup show for this component?".
import type { ComponentJS } from "rhizome";
import { SvelteMap } from "svelte/reactivity";
import type { ProjectFs } from "../../../../../vfs/fs";
import { readProjectDocs, type ProjectDoc } from "./docs";

/** What the documentation popup (DocHoverCard) shows for a component. */
export interface HoverDoc {
  /** The component's `full_name`, else its label. */
  title: string;
  tags: string[];
  content: string | undefined;
}

/** The parts of a component the popup reads. */
export type DocumentedComponent = Pick<
  ComponentJS,
  "label" | "full_name" | "tags"
>;

export class ComponentDocs {
  #docs = $state.raw<ProjectDoc[]>([]);
  #byLabel = $derived(
    new SvelteMap(this.#docs.map((doc) => [doc.key, doc.content] as const)),
  );

  /**
   * Reads the docs from `fs` (none without one). Call it from an `$effect`
   * and return its result, so a later read can't be overwritten by a stale
   * one still in flight.
   */
  load(fs: ProjectFs | null): () => void {
    let cancelled = false;
    if (fs === null) {
      this.#docs = [];
    } else {
      readProjectDocs(fs)
        .then((loaded) => {
          if (!cancelled) this.#docs = loaded;
        })
        .catch(() => {
          if (!cancelled) this.#docs = [];
        });
    }
    return () => {
      cancelled = true;
    };
  }

  /** The popup for `component`: null when it has neither a doc nor tags. */
  hoverDoc(component: DocumentedComponent | undefined): HoverDoc | null {
    if (!component) return null;
    const content = this.#byLabel.get(component.label);
    const tags = component.tags;
    if (content === undefined && tags.length === 0) return null;
    return {
      title: component.full_name.trim() || component.label,
      tags,
      content,
    };
  }
}

import type { SharingClient } from "../account/sharing";
import type { Completion } from "../components/editor/completion";
import { mentionAt } from "./threads";

/** Completes `@` and the start of a handle to a user or group. */
export function mentionCompletion(sharing: SharingClient): Completion {
  return {
    label: "People and groups",
    match: (before) => mentionAt(before, before.length),
    async search(query) {
      const found = await sharing.searchHandles(query);
      return found
        .filter((handle) => !handle.deactivated)
        .slice(0, 6)
        .map(({ handle, displayName, kind }) => ({
          insert: `@${handle}`,
          detail: `${displayName}${kind === "group" ? " · group" : ""}`,
        }));
    },
  };
}

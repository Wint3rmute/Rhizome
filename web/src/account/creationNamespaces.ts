// Where a newly created project can live (database mode): the account's own
// namespace or a group it owns, the same rule the server checks when the
// project's first save creates it (access::AccessContext::may_create_in).
import type { Account } from "./account";
import type { Group } from "./sharing";

/** One choice in the new-project namespace picker. */
export interface CreationNamespace {
  /** The namespace handle the project's address starts with. */
  handle: string;
  /** What the picker shows for it. */
  label: string;
}

/** The account's namespace first, then the groups it owns, in list order. */
export function creationNamespaces(
  account: Account,
  groups: readonly Group[],
): CreationNamespace[] {
  return [
    { handle: account.handle, label: `@${account.handle} (your namespace)` },
    ...groups
      .filter((group) => group.yourRole === "owner")
      .map((group) => ({
        handle: group.handle,
        label: `@${group.handle} (${group.displayName})`,
      })),
  ];
}

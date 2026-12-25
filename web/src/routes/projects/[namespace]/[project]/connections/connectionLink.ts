import { resolve } from "$app/paths";
import type { ResolvedPathname } from "$app/types";
import { projectParams } from "../../../../../vfs/projectId";
import { pinQuery } from "../../../../../history/history";
import { projectPin } from "../../../../../history/pin.svelte";
import { codeLocationQuery } from "../../../../../components/diagnosticLocation";
import type { ConnectionRef } from "../../../../../actionLog";

export function connectionHref(
  projectId: string,
  ref: ConnectionRef,
  scoped = true,
): ResolvedPathname {
  const path = resolve(
    "/projects/[namespace]/[project]/connections/[connection]",
    { ...projectParams(projectId), connection: encodeURIComponent(ref.label) },
  );
  const query = new URLSearchParams(pinQuery(projectPin.pin));
  if (scoped) query.set("scope", ref.scopePath);
  return `${path}/${query.size ? `?${query.toString()}` : ""}` as ResolvedPathname;
}

export function codeHref(
  projectId: string,
  line?: number,
  file = "main.hcl",
): ResolvedPathname {
  const path = resolve(
    "/projects/[namespace]/[project]/code",
    projectParams(projectId),
  );
  const query = new URLSearchParams(
    codeLocationQuery({ file, line: line ?? null }),
  );
  for (const [key, value] of new URLSearchParams(pinQuery(projectPin.pin))) {
    query.set(key, value);
  }
  return `${path}?${query.toString()}` as ResolvedPathname;
}

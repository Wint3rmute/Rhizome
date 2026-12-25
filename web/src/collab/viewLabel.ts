// What a tab shows, in words, for other people's list of who is viewing a
// project (`projectLock.setView`): the page and, when it names one, the
// view or file open on it.

/** Page names as the navbar spells them, by route segment. */
const PAGES: Record<string, string> = {
  overview: "Overview",
  modeling: "Modeling",
  connections: "Connections",
  code: "Code",
  inventory: "Inventory",
  interfaces: "Interfaces",
  flows: "Flows",
  threads: "Threads",
  history: "History",
  settings: "Settings",
};

/**
 * `Modeling › drone.hcl` for `<base>/projects/<projectId>/modeling/drone.hcl`;
 * just the page for a page that names nothing; null outside the project or
 * on a page without a name.
 */
export function viewLabel(
  pathname: string,
  projectId: string,
  basePath = "",
): string | null {
  const prefix = `${basePath}/projects/${projectId}/`;
  if (!pathname.startsWith(prefix)) return null;
  const [segment = "", ...rest] = pathname
    .slice(prefix.length)
    .split("/")
    .filter((part) => part !== "");
  const name = PAGES[segment];
  if (name === undefined) return null;
  const detail = rest.map((part) => decodeURIComponent(part)).join("/");
  return detail === "" ? name : `${name} › ${detail}`;
}

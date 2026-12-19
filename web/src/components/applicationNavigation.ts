import { resolve } from "$app/paths";
import type { ResolvedPathname } from "$app/types";
import type { Account } from "../account/account";
import { builtin } from "../iconHelper";

function link(label: string, icon: string, href: ResolvedPathname) {
  return { label, icon: builtin(icon), href };
}

export function adminPages() {
  return [
    link("Users", "users", resolve("/admin/users")),
    link("Manage groups", "users-round", resolve("/groups")),
    link("Audit trail", "scroll-text", resolve("/admin/events")),
    link("Instance settings", "settings-2", resolve("/admin/settings")),
  ];
}

export function applicationSections(accounts: boolean, viewer: Account | null) {
  const workspace = [
    link("Home", "house", resolve("/")),
    link("All projects", "folders", resolve("/projects")),
  ];
  if (accounts && viewer) {
    workspace.push(
      link(
        "Your projects",
        "folder-open",
        resolve("/projects/[namespace]", { namespace: viewer.handle }),
      ),
      link("Groups", "users-round", resolve("/groups")),
    );
  }
  const settings = [
    link("Application settings", "sliders-vertical", resolve("/settings")),
  ];
  if (accounts)
    settings.push(
      link("Access tokens", "key-round", resolve("/settings/tokens")),
    );
  const sections = [
    { label: "Workspace", links: workspace },
    { label: accounts ? "Account" : "Preferences", links: settings },
  ];
  if (accounts && viewer?.isAdmin) {
    sections.push({
      label: "Administration",
      links: [
        // Groups already has a single home in Workspace.
        ...adminPages().filter((item) => item.href !== resolve("/groups")),
      ],
    });
  }
  return sections;
}

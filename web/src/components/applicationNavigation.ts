import { resolve } from "$app/paths";
import type { ResolvedPathname } from "$app/types";
import type { Account } from "../account/account";
import { builtin } from "../iconHelper";

function link(label: string, icon: string, href: ResolvedPathname) {
  return { label, icon: builtin(icon), href };
}

export function adminPages() {
  return [
    {
      ...link("Users", "users", resolve("/admin/users")),
      description: "Review accounts and manage access.",
    },
    {
      ...link("Manage groups", "users-round", resolve("/groups")),
      description: "Create groups and manage memberships.",
    },
    {
      ...link("Audit trail", "scroll-text", resolve("/admin/events")),
      description: "Review sign-ins and changes across the instance.",
    },
    {
      ...link("Instance settings", "settings-2", resolve("/admin/settings")),
      description: "Control embed links for all projects.",
    },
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
        link("Admin area", "shield-user", resolve("/admin")),
        // Groups already has a single home in Workspace.
        ...adminPages().filter((item) => item.href !== resolve("/groups")),
      ],
    });
  }
  return sections;
}

// The palette's rows for the site root and the projects list, where no
// project is open: open any project, or start a new one. Built here and
// *acted* by the host (see ./ProjectListPaletteHost.svelte), like the
// project palette's rows.
import type { PaletteItem } from "../components/palette/commandPalette";
import { cycleThemeItem } from "./actionItems";
import { resolveIcon } from "../iconHelper";
import { projectParams } from "../vfs/projectId";
import type { Project } from "../vfs/types";

export const PROJECTS_GROUP = "Projects";

export function projectListItems(
  projects: readonly Project[],
  {
    onOpen,
    onCreateEmpty,
    onCreateFromExample,
    onCycleTheme,
  }: {
    onOpen: (project: Project) => void;
    onCreateEmpty: () => void;
    onCreateFromExample: () => void;
    onCycleTheme: () => void;
  },
): PaletteItem[] {
  return [
    ...projects.map<PaletteItem>((project) => ({
      id: `command:project:open:${project.id}`,
      label: `Open Project: ${project.namespaceDisplayName ?? projectParams(project.id).namespace} / ${project.name}`,
      icon: resolveIcon("folder-open"),
      group: PROJECTS_GROUP,
      hint: "open project",
      action: () => {
        onOpen(project);
      },
    })),
    {
      id: "command:project:new",
      label: "Create new empty project",
      icon: resolveIcon("sparkles"),
      group: PROJECTS_GROUP,
      hint: "new blank project",
      action: onCreateEmpty,
    },
    {
      id: "command:project:example",
      label: "Create project from example",
      icon: resolveIcon("rocket"),
      group: PROJECTS_GROUP,
      hint: "new project example architecture",
      action: onCreateFromExample,
    },
    cycleThemeItem(onCycleTheme),
  ];
}

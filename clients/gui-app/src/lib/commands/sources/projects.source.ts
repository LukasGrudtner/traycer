/**
 * The palette's project commands: create one, and open the page of each.
 */
import { useMemo } from "react";
import type { CommandItem, ReactCommandSource } from "@/lib/commands/types";
import type { Project } from "@/lib/projects/project-model";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectActiveProjects,
  selectArchivedProjects,
  useProjectsStore,
} from "@/stores/projects/projects-store";

const NEW_PROJECT_ITEM: CommandItem = {
  id: "projects:new",
  label: "New project",
  description:
    "Create a project that groups related tasks, instructions and notes.",
  keywords: ["project", "create"],
  group: "actions",
  scope: "actions",
  shortcut: null,
  actionId: null,
  subpage: null,
  run: () => {
    useProjectSurfaceStore.getState().openCreateProject({
      fileTaskId: null,
      fileTaskTitle: null,
      bindDraftId: null,
    });
  },
};

export const projectsSource: ReactCommandSource = {
  id: "projects",
  useItems: () => {
    const projects = useProjectsStore(selectActiveProjects);
    const archived = useProjectsStore(selectArchivedProjects);
    return useMemo<ReadonlyArray<CommandItem>>(
      () => [
        NEW_PROJECT_ITEM,
        ...projects.map(activeProjectItem),
        ...archived.map(archivedProjectItem),
      ],
      [projects, archived],
    );
  },
};

function activeProjectItem(project: Project): CommandItem {
  return {
    id: `projects:open:${project.id}`,
    label: `Open project: ${project.name}`,
    description: null,
    keywords: ["project", project.name],
    group: "navigation",
    scope: "actions",
    shortcut: null,
    actionId: null,
    subpage: null,
    run: () => {
      useProjectSurfaceStore.getState().openProjectPage(project.id, "tasks");
    },
  };
}

/** Opens where Restore and Delete are. Same id as while active, so pins hold. */
function archivedProjectItem(project: Project): CommandItem {
  return {
    id: `projects:open:${project.id}`,
    label: `Open project: ${project.name} (archived)`,
    description: null,
    keywords: ["project", "archived", project.name],
    group: "navigation",
    scope: "actions",
    shortcut: null,
    actionId: null,
    subpage: null,
    run: () => {
      useProjectSurfaceStore.getState().openProjectPage(project.id, "settings");
    },
  };
}

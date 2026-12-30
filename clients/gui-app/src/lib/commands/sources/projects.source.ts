/**
 * The palette's project commands: create one; for each active project, open
 * its page or start a task in it; for each archived one, open its page.
 */
import { useMemo } from "react";
import type { CommandItem, ReactCommandSource } from "@/lib/commands/types";
import type { Project } from "@/lib/projects/project-model";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectActiveProjects,
  selectArchivedProjects,
  useProjectsStore,
  useProjectsWritable,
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
    const writable = useProjectsWritable();
    return useMemo<ReadonlyArray<CommandItem>>(
      () => [
        { ...NEW_PROJECT_ITEM, disabled: !writable },
        ...projects.flatMap(projectItems),
        ...archived.map(archivedProjectItem),
      ],
      [projects, archived, writable],
    );
  },
};

function projectItems(project: Project): ReadonlyArray<CommandItem> {
  return [
    {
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
    },
    {
      id: `projects:new-task:${project.id}`,
      label: `New task in ${project.name}`,
      description: null,
      keywords: ["project", "task", "create", project.name],
      group: "actions",
      scope: "actions",
      shortcut: null,
      actionId: null,
      subpage: null,
      run: () => {
        useProjectSurfaceStore
          .getState()
          .requestNewTask(project.id, crypto.randomUUID());
      },
    },
  ];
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

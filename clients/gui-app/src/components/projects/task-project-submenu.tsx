import type { ReactNode } from "react";
import { Folders } from "lucide-react";
import { toast } from "sonner";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import {
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { isRealEpicTitle } from "@/lib/display-title";
import type { Project } from "@/lib/projects/project-model";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectActiveProjects,
  selectTaskProject,
  useProjectsStore,
  useProjectsWritable,
} from "@/stores/projects/projects-store";

/** A task menu's Project: files the task in a project, moves it or takes it out. */
export function TaskProjectSubmenu(props: {
  readonly taskId: string;
  /** The task's title as the menu's row holds it, a placeholder included. */
  readonly title: string;
  /** Drawn in a dropdown menu rather than a context menu. */
  readonly dropdown: boolean;
}): ReactNode {
  const projects = useProjectsStore(selectActiveProjects);
  const writable = useProjectsWritable();
  const current = useProjectsStore((state) =>
    selectTaskProject(state, props.taskId),
  );
  const Sub = props.dropdown ? DropdownMenuSub : ContextMenuSub;
  const SubTrigger = props.dropdown
    ? DropdownMenuSubTrigger
    : ContextMenuSubTrigger;
  const SubContent = props.dropdown
    ? DropdownMenuSubContent
    : ContextMenuSubContent;
  const RadioGroup = props.dropdown
    ? DropdownMenuRadioGroup
    : ContextMenuRadioGroup;
  const RadioItem = props.dropdown
    ? DropdownMenuRadioItem
    : ContextMenuRadioItem;
  const Item = props.dropdown ? DropdownMenuItem : ContextMenuItem;
  const Separator = props.dropdown
    ? DropdownMenuSeparator
    : ContextMenuSeparator;
  // A project stores no placeholder: a task not titled yet is filed with none.
  const storedTitle = isRealEpicTitle(props.title) ? props.title : "";
  const fileIn = (projectId: string): void => {
    if (projectId === current?.id) return;
    const saved = useProjectsStore.getState().fileTask({
      projectId,
      taskId: props.taskId,
      title: storedTitle,
      now: Date.now(),
    });
    // Not saved, which the store has said where storage refused it.
    if (!saved) return;
    // A project at its task limit takes no more, and the store says nothing.
    const filed = selectTaskProject(useProjectsStore.getState(), props.taskId);
    if (filed?.id !== projectId) {
      toast.error("This project is full. Remove a task from it first.");
    }
  };
  const openProject = (project: Project): void => {
    useProjectSurfaceStore
      .getState()
      .openProjectPage(project.id, project.archived ? "settings" : "tasks");
  };
  const unfile = (): void => {
    useProjectsStore
      .getState()
      .unfileTask({ taskId: props.taskId, now: Date.now() });
  };
  const createProject = (): void => {
    useProjectSurfaceStore.getState().openCreateProject({
      fileTaskId: props.taskId,
      fileTaskTitle: storedTitle,
      bindDraftId: null,
    });
  };
  return (
    <Sub>
      <SubTrigger>
        <Folders />
        Project
      </SubTrigger>
      <SubContent className="min-w-48 max-w-xs">
        {projects.length === 0 ? null : (
          <RadioGroup value={current?.id ?? ""} onValueChange={fileIn}>
            {projects.map((project) => (
              <RadioItem key={project.id} value={project.id}>
                <OrganizationDot color={project.color} />
                <span className="truncate">{project.name}</span>
              </RadioItem>
            ))}
          </RadioGroup>
        )}
        {projects.length === 0 ? null : <Separator />}
        {current === null ? null : (
          <>
            <Item onSelect={() => openProject(current)}>Open project</Item>
            <Item onSelect={unfile}>Remove from project</Item>
          </>
        )}
        <Item disabled={!writable} onSelect={createProject}>
          New project…
        </Item>
      </SubContent>
    </Sub>
  );
}

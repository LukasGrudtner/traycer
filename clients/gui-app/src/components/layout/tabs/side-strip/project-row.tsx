import type { ReactNode } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Plus } from "lucide-react";
import { OrganizationDot } from "@/components/organization/organization-metadata";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import { useOpenProjectMainChat } from "@/hooks/projects/use-open-project-main-chat";
import { useUnfiledDraftOnScreen } from "@/hooks/projects/use-unfiled-draft-on-screen";
import type { Project, ProjectMainChat } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
import { putLandingDraftInProject } from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { openRowMenuFromKeyboard } from "./open-row-menu-from-keyboard";
import {
  SIDE_TAB_HOVER_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";

/**
 * One project of the Projects list: a button that opens its page, a "+" shown
 * on hover or focus, and a menu. The "+" takes the new task on screen into the
 * project while that one is in none, and starts another otherwise. The row
 * button is also what a drag picks the row up by.
 */
export function ProjectRow(props: {
  readonly project: Project;
  /** How many of the project's tasks are open as tabs in this window. */
  readonly openTaskCount: number;
  /** An action of the row has taken the person elsewhere. */
  readonly onPicked: () => void;
}): ReactNode {
  const { project, openTaskCount, onPicked } = props;
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: project.id });
  const draftOnScreen = useUnfiledDraftOnScreen();
  const open = (): void => {
    useProjectSurfaceStore.getState().openProjectPage(project.id, "tasks");
    onPicked();
  };
  const newTask = (): void => {
    useProjectSurfaceStore
      .getState()
      .requestNewTask(project.id, crypto.randomUUID());
    onPicked();
  };
  const addDraftOnScreen = (draftId: string): void => {
    putLandingDraftInProject(draftId, project.id);
    onPicked();
  };
  const edit = (): void => {
    useProjectSurfaceStore.getState().openProjectPage(project.id, "settings");
    onPicked();
  };
  const archive = (): void => {
    useProjectsStore.getState().setProjectArchived({
      projectId: project.id,
      archived: true,
      now: Date.now(),
    });
  };
  const askToDelete = (): void => {
    useProjectSurfaceStore.getState().openDeleteProject(project.id);
    onPicked();
  };
  return (
    <li
      ref={setNodeRef}
      data-testid={`side-strip-project-${project.id}`}
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition ?? undefined,
      }}
      className={cn("relative", isDragging && "z-10 opacity-80")}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className={cn(
              "group/project-row flex h-8 items-center gap-1 rounded-lg pe-1",
              SIDE_TAB_HOVER_CLASS,
            )}
          >
            <button
              type="button"
              {...listeners}
              onClick={open}
              onKeyDown={openRowMenuFromKeyboard}
              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-start outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <OrganizationDot color={project.color} />
              <span
                className={cn(SIDE_TAB_TITLE_CLASS, "min-w-0 flex-1 truncate")}
              >
                {project.name}
              </span>
              {openTaskCount === 0 ? null : (
                <span className="shrink-0 text-ui-xs text-muted-foreground tabular-nums">
                  {openTaskCount} open
                </span>
              )}
            </button>
            <TooltipWrapper
              label={draftOnScreen === null ? "New task" : "Add this task"}
              side="top"
              sideOffset={undefined}
              align={undefined}
            >
              <Button
                type="button"
                variant="muted"
                size="icon-xs"
                aria-label={
                  draftOnScreen === null
                    ? `New task in ${project.name}`
                    : `Add this task to ${project.name}`
                }
                className="opacity-0 transition-opacity group-hover/project-row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                onClick={() => {
                  if (draftOnScreen === null) newTask();
                  else addDraftOnScreen(draftOnScreen);
                }}
              >
                <Plus aria-hidden />
              </Button>
            </TooltipWrapper>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={open}>Open</ContextMenuItem>
          {project.mainChat === null ? null : (
            <OpenMainChatMenuItem
              mainChat={project.mainChat}
              onPicked={onPicked}
            />
          )}
          <ContextMenuItem onSelect={newTask}>New task</ContextMenuItem>
          <ContextMenuItem onSelect={edit}>Edit</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={archive}>Archive</ContextMenuItem>
          <ContextMenuItem variant="destructive" onSelect={askToDelete}>
            Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}

/** Mounted with the open menu only, so a row reads nothing for it at rest. */
function OpenMainChatMenuItem(props: {
  readonly mainChat: ProjectMainChat;
  readonly onPicked: () => void;
}): ReactNode {
  const openMainChat = useOpenProjectMainChat();
  return (
    <ContextMenuItem
      onSelect={() => {
        openMainChat(props.mainChat);
        props.onPicked();
      }}
    >
      Open main chat
    </ContextMenuItem>
  );
}

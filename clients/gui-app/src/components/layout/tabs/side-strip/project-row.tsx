import type { ReactNode } from "react";
import type { DraggableSyntheticListeners } from "@dnd-kit/core";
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
  ProjectHeaderRow,
  type ProjectHeaderParts,
} from "./project-header-row";
import {
  SIDE_TAB_HOVER_CLASS,
  SIDE_TAB_META_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";

/**
 * One project of the Projects list, sortable among them; its button is what a
 * drag picks it up by.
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
      <ProjectRowControls
        project={project}
        openTaskCount={openTaskCount}
        dragListeners={listeners}
        onPicked={onPicked}
        header={null}
        current={false}
        onNewTask={noNewTaskStep}
      />
    </li>
  );
}

/** The Projects list has nothing more to do when a task is started from it. */
const noNewTaskStep = (): void => undefined;

/**
 * A project's name as a button that opens its page, a "+" shown on hover or
 * focus, and the project's menu. The "+" takes the new task on screen into the
 * project while that one is in none, and starts another otherwise.
 */
export function ProjectRowControls(props: {
  readonly project: Project;
  readonly openTaskCount: number;
  readonly dragListeners: DraggableSyntheticListeners;
  readonly onPicked: () => void;
  /** What a By project header adds, `null` in the Projects list. */
  readonly header: ProjectHeaderParts | null;
  /** Whether the project holds the active tab. */
  readonly current: boolean;
  /** Runs as a task is started in the project, or put in it, from here. */
  readonly onNewTask: () => void;
}): ReactNode {
  const { project, openTaskCount, onPicked } = props;
  const draftOnScreen = useUnfiledDraftOnScreen();
  const open = (): void => {
    useProjectSurfaceStore.getState().openProjectPage(project.id, "tasks");
    onPicked();
  };
  const newTask = (): void => {
    props.onNewTask();
    useProjectSurfaceStore
      .getState()
      .requestNewTask(project.id, crypto.randomUUID());
    onPicked();
  };
  const addDraftOnScreen = (draftId: string): void => {
    props.onNewTask();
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
  const { header } = props;
  const addLabel =
    draftOnScreen === null
      ? `New task in ${project.name}`
      : `Add this task to ${project.name}`;
  const addButton = (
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
        aria-label={addLabel}
        className="opacity-0 transition-opacity group-hover/project-row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
        onClick={() => {
          if (draftOnScreen === null) newTask();
          else addDraftOnScreen(draftOnScreen);
        }}
      >
        <Plus aria-hidden />
      </Button>
    </TooltipWrapper>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {header === null ? (
          <div
            className={cn(
              "group/project-row flex h-8 items-center gap-1 rounded-lg pe-1",
              SIDE_TAB_HOVER_CLASS,
            )}
          >
            <button
              type="button"
              {...props.dragListeners}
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
                <span
                  className={cn(
                    SIDE_TAB_META_CLASS,
                    "shrink-0 text-muted-foreground tabular-nums",
                  )}
                >
                  {openTaskCount} open
                </span>
              )}
            </button>
            {addButton}
          </div>
        ) : (
          <ProjectHeaderRow
            header={header}
            add={addButton}
            name={project.name}
            note={null}
            color={project.color}
            current={props.current}
            onOpen={open}
          />
        )}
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

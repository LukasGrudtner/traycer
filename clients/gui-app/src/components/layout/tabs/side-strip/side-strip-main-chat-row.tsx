import type { ReactNode } from "react";
import { X } from "lucide-react";
import { MainChatGlyph } from "@/components/projects/main-chat-label";
import { Button } from "@/components/ui/button";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import { useOpenProjectMainChat } from "@/hooks/projects/use-open-project-main-chat";
import type { Project, ProjectMainChat } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
import { useProjectsStore } from "@/stores/projects/projects-store";
import {
  SIDE_STRIP_NESTED_ROW_CLASS,
  SIDE_STRIP_TASK_MARK_CLASS,
  SIDE_TAB_HOVER_CLASS,
  SIDE_TAB_ROW_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";

/**
 * A project's main chat where none of its run's tabs holds it: a row that opens
 * it, or focuses it where it is open. Once its task is gone, the row only
 * offers to take the task out of the project, which forgets the main chat.
 */
export function SideStripMainChatRow(props: {
  readonly project: Project;
  readonly mainChat: ProjectMainChat;
  readonly gone: boolean;
}): ReactNode {
  const { project, mainChat } = props;
  const { taskId } = mainChat;
  const openMainChat = useOpenProjectMainChat();
  const rowClass = cn(
    "flex shrink-0 items-center text-muted-foreground [-webkit-app-region:no-drag]",
    SIDE_TAB_ROW_CLASS,
    SIDE_STRIP_NESTED_ROW_CLASS,
    SIDE_TAB_TITLE_CLASS,
  );
  // The glyph takes the marks' slot, so the name starts where the tasks' do.
  const label = (
    <span className="flex min-w-0 items-center gap-2">
      <span className={SIDE_STRIP_TASK_MARK_CLASS}>
        <MainChatGlyph />
      </span>
      <span className="truncate">Main chat</span>
    </span>
  );
  if (!props.gone) {
    return (
      <button
        type="button"
        data-testid={`side-strip-main-chat-${project.id}`}
        aria-label={`Main chat in ${project.name}`}
        className={cn(
          rowClass,
          SIDE_TAB_HOVER_CLASS,
          "text-start outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        )}
        onClick={() => openMainChat(mainChat)}
      >
        {label}
      </button>
    );
  }
  return (
    <div
      data-testid={`side-strip-main-chat-${project.id}`}
      className={rowClass}
    >
      {label}
      <span className="min-w-0 flex-1 truncate text-ui-xs">
        No longer available
      </span>
      {project.archived ? null : (
        <TooltipWrapper
          label="Remove from project"
          side="top"
          sideOffset={undefined}
          align={undefined}
        >
          <Button
            type="button"
            variant="muted"
            size="icon-xs"
            aria-label={`Remove Main chat from ${project.name}`}
            onClick={() => {
              useProjectsStore
                .getState()
                .unfileTask({ taskId, now: Date.now() });
            }}
          >
            <X aria-hidden />
          </Button>
        </TooltipWrapper>
      )}
    </div>
  );
}

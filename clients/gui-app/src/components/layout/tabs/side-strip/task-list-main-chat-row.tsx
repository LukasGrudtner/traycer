import { useMemo, type ReactNode } from "react";
import { X } from "lucide-react";
import { MainChatLabel } from "@/components/projects/main-chat-label";
import { Button } from "@/components/ui/button";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import { useEpicGetTaskContexts } from "@/hooks/epic/use-epic-get-task-contexts-query";
import { useIsMainChatGone } from "@/hooks/projects/use-is-main-chat-gone";
import { useOpenProjectMainChat } from "@/hooks/projects/use-open-project-main-chat";
import type { Project, ProjectMainChat } from "@/lib/projects/project-model";
import { cn } from "@/lib/utils";
import {
  authorizesCloudCapability,
  useAuthStore,
} from "@/stores/auth/auth-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import {
  SIDE_TAB_HOVER_CLASS,
  SIDE_TAB_TITLE_CLASS,
} from "./side-strip-tokens";
import { useTaskListInDrawer } from "./task-list-in-drawer";

/**
 * A project's main chat where none of the section's tabs holds it: the row
 * opens it, or focuses it where it is open. Once its task is gone, the row only
 * offers to take the task out of the project, which forgets the main chat.
 */
export function TaskListMainChatRow(props: {
  readonly project: Project;
  readonly chat: ProjectMainChat;
}): ReactNode {
  const { project, chat } = props;
  const { taskId } = chat;
  const openMainChat = useOpenProjectMainChat();
  const inDrawer = useTaskListInDrawer();
  const gone = useMainChatGone(chat);
  // The phone's drawer gives its rows a line a finger can take.
  const rowClass = cn(
    "flex shrink-0 items-center gap-2 rounded-lg text-muted-foreground [-webkit-app-region:no-drag]",
    inDrawer ? "min-h-8.5 ps-4 pe-2" : "h-8 px-2",
    SIDE_TAB_TITLE_CLASS,
  );

  if (!gone) {
    return (
      <button
        type="button"
        data-testid={`task-list-main-chat-${project.id}`}
        aria-label={`Main chat in ${project.name}`}
        className={cn(
          rowClass,
          SIDE_TAB_HOVER_CLASS,
          "text-start outline-none select-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        )}
        onClick={() => openMainChat(chat)}
      >
        <MainChatLabel />
      </button>
    );
  }
  return (
    <div data-testid={`task-list-main-chat-${project.id}`} className={rowClass}>
      <MainChatLabel />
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

/** Whether the computer the chat is on has answered that its task is gone. */
function useMainChatGone(chat: ProjectMainChat): boolean {
  const userId = useAuthStore((state) => state.contextMetadata?.userId ?? null);
  const cloudAuthorized = useAuthStore((state) =>
    authorizesCloudCapability(state.status),
  );
  const taskIds = useMemo(() => [chat.taskId], [chat.taskId]);
  const { resolutionsById } = useEpicGetTaskContexts(taskIds, userId, {
    enabled: cloudAuthorized,
  });
  const isMainChatGone = useIsMainChatGone();
  return isMainChatGone(chat, resolutionsById.get(chat.taskId));
}

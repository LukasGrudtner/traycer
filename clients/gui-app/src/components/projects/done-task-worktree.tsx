import type { ReactNode } from "react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useEpicGetTaskContexts } from "@/hooks/epic/use-epic-get-task-contexts-query";
import { useOrganization } from "@/hooks/organization/organization-context";
import { useTaskKeptWorktrees } from "@/hooks/worktree/use-task-kept-worktrees-query";
import {
  authorizesCloudCapability,
  useAuthStore,
} from "@/stores/auth/auth-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import {
  requestDoneWorktreeCleanup,
  useDoneWorktreeStore,
} from "@/stores/worktree/done-worktree-store";

/** On a done task's row: its worktree is still there, and can be deleted. */
export function DoneTaskWorktree(props: {
  readonly taskId: string;
}): ReactNode {
  const { taskId } = props;
  const organization = useOrganization();
  const { kept, deletable, sharedWithTaskIds } = useTaskKeptWorktrees(taskId);
  const running = useDoneWorktreeStore(
    (state) =>
      state.runningTaskIds.includes(taskId) ||
      state.queued.some((request) => request.taskId === taskId),
  );
  if (!kept) return null;
  return (
    <>
      <Badge variant="muted" size="xs">
        Worktree kept
      </Badge>
      {sharedWithTaskIds.length === 0 ? null : (
        <SharedWith taskIds={sharedWithTaskIds} />
      )}
      {deletable && organization !== null ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={running}
          onClick={() =>
            requestDoneWorktreeCleanup({
              taskId,
              trigger: "asked",
              organizationClient: organization.client,
              organizationHostId: organization.client.getActiveHostId(),
              userId: organization.userId,
              commandId: null,
            })
          }
        >
          {running ? (
            <AgentSpinningDots
              className={undefined}
              testId={undefined}
              variant={undefined}
            />
          ) : null}
          Delete worktree…
        </Button>
      ) : null}
    </>
  );
}

/** Names the other tasks that hold a worktree back. */
function SharedWith(props: {
  readonly taskIds: readonly string[];
}): ReactNode {
  const userId = useAuthStore((state) => state.contextMetadata?.userId ?? null);
  const cloudAuthorized = useAuthStore((state) =>
    authorizesCloudCapability(state.status),
  );
  const projects = useProjectsStore((state) => state.projects);
  const { tasksById } = useEpicGetTaskContexts(props.taskIds, userId, {
    enabled: cloudAuthorized,
  });
  const names = props.taskIds.map((taskId) => {
    const title =
      tasksById.get(taskId)?.epic?.light?.title ||
      projects
        .flatMap((project) => project.tasks)
        .find((task) => task.taskId === taskId)?.title;
    return title ? `"${title}"` : "another task";
  });
  return (
    <span className="min-w-0 truncate text-ui-xs text-muted-foreground">
      Also used by {names.join(", ")}
    </span>
  );
}

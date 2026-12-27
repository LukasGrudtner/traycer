import { useEffect, useMemo } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { isConfirmedAbsentTaskContext } from "@traycer/protocol/host/epic/unary-schemas";
import { useHistoryOpenItem } from "@/components/epics/use-history-open-item";
import {
  buildHistoryItemsFromTasks,
  type HistoryItem,
} from "@/components/home/data/home-page.data";
import { Button } from "@/components/ui/button";
import { useEpicDeleteInFlightReader } from "@/hooks/epic/use-epic-batch-delete-mutation";
import { useEpicGetTaskContexts } from "@/hooks/epic/use-epic-get-task-contexts-query";
import { openEpicFromList } from "@/lib/commands/actions/open-epic-from-list";
import {
  displayTitle,
  epicDisplayTitle,
  isRealEpicTitle,
} from "@/lib/display-title";
import type { HistoryListedTask } from "@/lib/history-composition/history-row-peer";
import type { Project, ProjectTask } from "@/lib/projects/project-model";
import {
  decodeStringMapSnapshot,
  encodeStringMapSnapshot,
} from "@/lib/string-map-snapshot";
import {
  authorizesCloudCapability,
  useAuthStore,
} from "@/stores/auth/auth-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

interface LiveTaskTitle {
  /** The title as the task holds it, empty for one not titled yet. */
  readonly raw: string;
  readonly shown: string;
}

function liveTaskTitle(task: HistoryListedTask): LiveTaskTitle | null {
  const epic = task.epic?.light;
  if (epic !== null && epic !== undefined) {
    return {
      raw: epic.title,
      shown: epicDisplayTitle({
        title: epic.title,
        initialUserPrompt: epic.initialUserPrompt,
      }),
    };
  }
  const phase = task.phase?.light;
  if (phase === null || phase === undefined) return null;
  return { raw: phase.title, shown: displayTitle(phase.title, "phase") };
}

/** The task's name as it answers, else the stored one, else a fallback. */
function rowTitle(stored: string, live: HistoryListedTask | undefined): string {
  const answered = live === undefined ? null : liveTaskTitle(live);
  if (answered !== null && isRealEpicTitle(answered.raw)) return answered.raw;
  if (isRealEpicTitle(stored)) return stored;
  return answered?.shown ?? displayTitle(stored, "epic");
}

/** The task's History row as of now, `null` for one that has none. */
function historyItemNow(
  live: HistoryListedTask,
  userId: string | null,
  localHomedTaskIds: ReadonlySet<string>,
): HistoryItem | null {
  const items = buildHistoryItemsFromTasks(
    [live],
    Date.now(),
    userId,
    localHomedTaskIds,
  );
  return items.at(0) ?? null;
}

export function ProjectTasksTab(props: {
  readonly project: Project;
  readonly onNewTask: () => void;
}) {
  const { project } = props;
  const userId = useAuthStore((state) => state.contextMetadata?.userId ?? null);
  const cloudAuthorized = useAuthStore((state) =>
    authorizesCloudCapability(state.status),
  );
  const taskIds = useMemo(
    () => project.tasks.map((task) => task.taskId),
    [project.tasks],
  );
  const { tasksById, resolutionsById, localHomedTaskIds } =
    useEpicGetTaskContexts(taskIds, userId, { enabled: cloudAuthorized });
  const newestFirst = useMemo(
    () =>
      [...project.tasks].sort((left, right) => right.addedAt - left.addedAt),
    [project.tasks],
  );

  // The stored title is what shows before the task answers, and for good where
  // it cannot be asked, so a newer one replaces it. Written when the answered
  // titles move, not when the stored ones do: two windows with different
  // answers would otherwise rewrite each other without end.
  const answeredTitles = encodeStringMapSnapshot(
    [...tasksById].flatMap(([taskId, task]): [string, string][] => {
      const title = liveTaskTitle(task)?.raw ?? "";
      return isRealEpicTitle(title) ? [[taskId, title]] : [];
    }),
  );
  useEffect(() => {
    for (const [taskId, title] of decodeStringMapSnapshot(answeredTitles)) {
      useProjectsStore
        .getState()
        .renameFiledTask({ taskId, title, now: Date.now() });
    }
  }, [answeredTitles]);

  const closeProjectPage = useProjectSurfaceStore(
    (state) => state.closeProjectPage,
  );
  const openHistoryItem = useHistoryOpenItem({
    onSelectEpic: closeProjectPage,
    onOpenItem: null,
  });
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isEpicDeleteInFlight = useEpicDeleteInFlightReader();

  function openTask(task: ProjectTask) {
    const live = tasksById.get(task.taskId);
    const item =
      live === undefined
        ? null
        : historyItemNow(live, userId, localHomedTaskIds);
    if (item !== null) {
      openHistoryItem(item);
      return;
    }
    // No row to hand over yet: the task still opens by its id.
    if (isEpicDeleteInFlight(task.taskId)) return;
    closeProjectPage();
    openEpicFromList(navigate, task.taskId, pathname, {
      title: task.title.length > 0 ? task.title : undefined,
      source: "direct_ui",
    });
  }

  if (newestFirst.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-ui-sm text-muted-foreground">
          No tasks in this project yet.
        </p>
        {project.archived ? null : (
          <Button type="button" size="sm" onClick={props.onNewTask}>
            New task
          </Button>
        )}
      </div>
    );
  }

  return (
    <ul aria-label="Tasks" className="space-y-0.5">
      {newestFirst.map((task) => {
        const title = rowTitle(task.title, tasksById.get(task.taskId));
        // Kept either way: a task reported gone can still exist on a computer
        // that was not asked, so only the person removes it.
        const absent = isConfirmedAbsentTaskContext(
          resolutionsById.get(task.taskId),
        );
        return (
          <li key={task.taskId} className="flex min-w-0 items-center gap-2">
            {absent ? (
              <div className="flex min-w-0 flex-1 items-center gap-2 px-2 text-ui-sm text-muted-foreground">
                <span className="truncate">{title}</span>
                <span className="shrink-0 text-ui-xs">No longer available</span>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="nav-row"
                className="min-w-0 flex-1"
                onClick={() => openTask(task)}
              >
                <span className="truncate">{title}</span>
              </Button>
            )}
            {project.archived ? null : (
              <Button
                type="button"
                variant="muted"
                size="sm"
                onClick={() => {
                  useProjectsStore.getState().unfileTask({
                    taskId: task.taskId,
                    now: Date.now(),
                  });
                }}
              >
                Remove from project
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

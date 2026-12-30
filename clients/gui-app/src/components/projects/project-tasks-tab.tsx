import { useEffect, useMemo } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { isConfirmedAbsentTaskContext } from "@traycer/protocol/host/epic/unary-schemas";
import { useHistoryOpenItem } from "@/components/epics/use-history-open-item";
import {
  buildHistoryItemsFromTasks,
  type HistoryItem,
} from "@/components/home/data/home-page.data";
import { DoneTaskWorktree } from "@/components/projects/done-task-worktree";
import { MainChatGlyph } from "@/components/projects/main-chat-label";
import { ProjectDoneTasks } from "@/components/projects/project-done-tasks";
import { ProjectMainChatCard } from "@/components/projects/project-main-chat-card";
import { ProjectTaskRow } from "@/components/projects/project-task-row";
import { Button } from "@/components/ui/button";
import {
  useOrganizationTasks,
  useOrganizationTaskSlices,
} from "@/hooks/organization/organization-context";
import { taskLifecycleOf } from "@/hooks/organization/use-task-lifecycle";
import { useEpicDeleteInFlightReader } from "@/hooks/epic/use-epic-batch-delete-mutation";
import { useEpicGetTaskContexts } from "@/hooks/epic/use-epic-get-task-contexts-query";
import { useIsMainChatGone } from "@/hooks/projects/use-is-main-chat-gone";
import { useOpenProjectMainChat } from "@/hooks/projects/use-open-project-main-chat";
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
  const openMainChat = useOpenProjectMainChat();
  const isMainChatGone = useIsMainChatGone();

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

  // Labels are asked for the tasks that can have them, as History does: not for
  // a phase, a task still local, or one with no answer to say which it is.
  const labelledTaskIds = useMemo(
    () =>
      buildHistoryItemsFromTasks(
        [...tasksById.values()],
        0,
        userId,
        localHomedTaskIds,
      )
        .filter(
          (item) =>
            item.taskType === "epic" &&
            item.isLocalHome !== true &&
            item.isPreservedOrphan !== true,
        )
        .map((item) => item.epicId),
    [tasksById, userId, localHomedTaskIds],
  );
  const organization = useOrganizationTasks(labelledTaskIds);
  const taskSlices = useOrganizationTaskSlices();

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

  const newTaskButton = project.archived ? null : (
    <Button type="button" size="sm" onClick={props.onNewTask}>
      New task
    </Button>
  );

  if (newestFirst.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <ProjectMainChatCard project={project} />
        <p className="text-ui-sm text-muted-foreground">
          No tasks in this project yet.
        </p>
        {newTaskButton}
      </div>
    );
  }

  const rows = newestFirst.map((task) => {
    const mainChat =
      project.mainChat?.taskId === task.taskId ? project.mainChat : null;
    // Kept either way: a task reported gone can still exist on a computer
    // that was not asked, so only the person removes it.
    const resolution = resolutionsById.get(task.taskId);
    const absent =
      mainChat === null
        ? isConfirmedAbsentTaskContext(resolution)
        : isMainChatGone(mainChat, resolution);
    return {
      task,
      mainChat,
      absent,
      done:
        !absent &&
        !localHomedTaskIds.has(task.taskId) &&
        taskLifecycleOf(
          taskSlices,
          organization?.userId ?? null,
          task.taskId,
        ) === "done",
    };
  });
  // The main chat leads the list, done or not; the rest keep their order.
  const main = rows.filter((row) => row.mainChat !== null);
  const rest = rows.filter((row) => row.mainChat === null);
  const open = [...main, ...rest.filter((row) => !row.done)];
  const done = rest.filter((row) => row.done);

  const renderRow = (row: (typeof rows)[number]) => (
    <ProjectTaskRow
      key={row.task.taskId}
      title={
        row.mainChat === null
          ? rowTitle(row.task.title, tasksById.get(row.task.taskId))
          : "Main chat"
      }
      icon={row.mainChat === null ? null : <MainChatGlyph />}
      absent={row.absent}
      done={row.done}
      worktree={
        row.done && row.mainChat === null ? (
          <DoneTaskWorktree taskId={row.task.taskId} />
        ) : null
      }
      onOpen={() => {
        if (row.mainChat === null) openTask(row.task);
        else openMainChat(row.mainChat);
      }}
      onRemove={
        project.archived
          ? null
          : () => {
              useProjectsStore.getState().unfileTask({
                taskId: row.task.taskId,
                now: Date.now(),
              });
            }
      }
    />
  );

  return (
    <div className="flex flex-col gap-3">
      <ProjectMainChatCard project={project} />
      {open.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-ui-sm text-muted-foreground">No open tasks.</p>
          {newTaskButton}
        </div>
      ) : (
        <ul aria-label="Tasks" className="space-y-0.5">
          {open.map(renderRow)}
        </ul>
      )}
      {done.length === 0 ? null : (
        <ProjectDoneTasks count={done.length}>
          {done.map(renderRow)}
        </ProjectDoneTasks>
      )}
    </div>
  );
}

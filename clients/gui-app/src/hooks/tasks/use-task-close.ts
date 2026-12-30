import { use, useCallback } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useCloseTaskTabs } from "@/components/layout/dialogs/use-close-tab-flow";
import { useEpicDeleteInFlightReader } from "@/hooks/epic/use-epic-batch-delete-mutation";
import {
  useSetTaskLifecycle,
  useTaskLifecycle,
  type TaskCloseIntent,
  type TaskLifecycle,
} from "@/hooks/organization/use-task-lifecycle";
import { TaskReopenWindowContext } from "@/hooks/tasks/task-reopen-window-context";
import { openEpicFromList } from "@/lib/commands/actions/open-epic-from-list";

export interface TaskClose {
  readonly state: TaskLifecycle;
  /**
   * False where the task cannot be closed at all: no organization, a host
   * without it, a task still local to this computer, or the assistant's.
   */
  readonly markable: boolean;
  /** Whether it can be changed right now. While it can't, both calls do nothing. */
  readonly canChange: boolean;
  /** Whether a change of this task is on its way, whichever control sent it. */
  readonly pending: boolean;
  /** Whether the task's labels have arrived. Until then `state` is a guess. */
  readonly loaded: boolean;
  /** Closes the task, then its tabs in this window. */
  readonly requestClose: (intent: TaskCloseIntent) => void;
  /** Opens the task again, then shows its tab. */
  readonly reopen: () => void;
}

/**
 * Closing and reopening one task, for every control that offers it.
 *
 * Neither call can be waited for: the control is often on the tab or in the
 * menu that goes away with it, so what follows the host's answer happens here,
 * whether or not the control is still there. A failure has been shown to the
 * person by then, and leaves the tabs as they were.
 *
 * It doesn't know whether the person may edit the task: the control checks.
 */
export function useTaskClose(taskId: string, title: string): TaskClose {
  const { state, markable, canChange, pending, loaded } =
    useTaskLifecycle(taskId);
  const setTaskLifecycle = useSetTaskLifecycle();
  const closeTaskTabs = useCloseTaskTabs();
  const closeWindow = use(TaskReopenWindowContext);
  const navigate = useNavigate();
  const router = useRouter();
  const isEpicDeleteInFlight = useEpicDeleteInFlightReader();

  const requestClose = useCallback(
    (intent: TaskCloseIntent) => {
      if (!canChange) return;
      void setTaskLifecycle(taskId, intent).then((accepted) => {
        if (accepted) closeTaskTabs(taskId);
      });
    },
    [canChange, closeTaskTabs, setTaskLifecycle, taskId],
  );

  const reopen = useCallback(() => {
    if (!canChange) return;
    void setTaskLifecycle(taskId, "open").then((accepted) => {
      // A delete started while the host was answering.
      if (!accepted || isEpicDeleteInFlight(taskId)) return;
      closeWindow?.();
      // The path is read now, not at the click: the person may have moved on.
      openEpicFromList(navigate, taskId, router.state.location.pathname, {
        title,
        source: "direct_ui",
      });
    });
  }, [
    canChange,
    closeWindow,
    isEpicDeleteInFlight,
    navigate,
    router,
    setTaskLifecycle,
    taskId,
    title,
  ]);

  return {
    state,
    markable,
    canChange,
    pending,
    loaded,
    requestClose,
    reopen,
  };
}

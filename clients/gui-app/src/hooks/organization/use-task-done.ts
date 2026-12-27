import { useCallback } from "react";
import type { OrganizationView } from "@traycer/protocol/host/organization/contracts";
import { useCloseTaskTabs } from "@/components/layout/dialogs/use-close-tab-flow";
import {
  taskLifecycleOf,
  useSetTaskLifecycle,
  useTaskLifecycle,
} from "@/hooks/organization/use-task-lifecycle";

export function isTaskDone(
  view: OrganizationView | undefined,
  userId: string | null,
  taskId: string,
): boolean {
  return taskLifecycleOf(view, userId, taskId) === "done";
}

export interface TaskDone {
  readonly done: boolean;
  /**
   * False where this task cannot be marked at all: no organization, a host
   * without it, or a task still local to this computer.
   */
  readonly markable: boolean;
  /** Whether it can be changed right now. */
  readonly canChange: boolean;
  /**
   * Resolves `true` once the host has accepted the change, `false` when it was
   * refused or not attempted. Marking done also closes the task's tabs.
   */
  readonly setDone: (done: boolean) => Promise<boolean>;
}

export function useTaskDone(taskId: string): TaskDone {
  const { state, markable, canChange } = useTaskLifecycle(taskId);
  const setTaskLifecycle = useSetTaskLifecycle();
  const closeTaskTabs = useCloseTaskTabs();
  const setDone = useCallback(
    async (done: boolean) => {
      if (!canChange) return false;
      const accepted = await setTaskLifecycle(taskId, done ? "done" : "open");
      if (accepted && done) closeTaskTabs(taskId);
      return accepted;
    },
    [canChange, closeTaskTabs, setTaskLifecycle, taskId],
  );
  return { done: state === "done", markable, canChange, setDone };
}

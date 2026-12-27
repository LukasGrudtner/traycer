import type { TaskCloseIntent } from "@/hooks/organization/use-task-lifecycle";

/** What each way of closing a task is called, wherever it is offered. */
export const TASK_CLOSE_ACTION: Readonly<Record<TaskCloseIntent, string>> = {
  done: "Mark done",
  dismissed: "Dismiss task",
};

export const TASK_REOPEN_ACTION = "Reopen";

export const TASK_NEEDS_EDIT_ACCESS =
  "You need edit access to change this task.";

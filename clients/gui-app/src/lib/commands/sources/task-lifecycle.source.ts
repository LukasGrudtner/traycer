/**
 * The palette's commands for the state of the task in front: close it as done
 * or dismissed, or reopen it.
 */
import { useMemo } from "react";
import type { CommandItem, ReactCommandSource } from "@/lib/commands/types";
import { readActiveEpicIdFromPath } from "@/lib/routes";
import {
  TASK_CLOSE_ACTION,
  TASK_NEEDS_EDIT_ACCESS,
  TASK_REOPEN_ACTION,
} from "@/lib/tasks/task-lifecycle-text";
import {
  useTaskLifecycleCommandStore,
  type TaskLifecycleCommands,
} from "@/stores/command-palette/task-lifecycle-command-store";

const CLOSE_KEYWORDS = ["task", "close", "finish", "archive"];

export const taskLifecycleSource: ReactCommandSource = {
  id: "task-lifecycle",
  useItems: (ctx) => {
    const commands = useTaskLifecycleCommandStore((state) => state.commands);
    // The active task stays the last one viewed while another page is in front,
    // where closing it would close something the person isn't looking at.
    const shownTaskId =
      readActiveEpicIdFromPath(ctx.pathname) === ctx.activeEpicId
        ? ctx.activeEpicId
        : null;
    return useMemo<ReadonlyArray<CommandItem>>(
      () =>
        commands === null || commands.taskId !== shownTaskId
          ? []
          : lifecycleItems(commands),
      [commands, shownTaskId],
    );
  },
};

function lifecycleItems(
  commands: TaskLifecycleCommands,
): ReadonlyArray<CommandItem> {
  const shared = {
    description: commands.needsEditAccess ? TASK_NEEDS_EDIT_ACCESS : null,
    group: "actions",
    scope: "actions",
    shortcut: null,
    actionId: null,
    subpage: null,
    disabled: !commands.enabled,
  } as const;
  if (commands.state !== "open")
    return [
      {
        ...shared,
        id: "task-lifecycle:reopen",
        label: TASK_REOPEN_ACTION,
        keywords: ["task", "open", "restore"],
        run: commands.reopen,
      },
    ];
  return [
    {
      ...shared,
      id: "task-lifecycle:done",
      label: TASK_CLOSE_ACTION.done,
      keywords: [...CLOSE_KEYWORDS, "complete"],
      run: () => commands.requestClose("done"),
    },
    {
      ...shared,
      id: "task-lifecycle:dismiss",
      label: TASK_CLOSE_ACTION.dismissed,
      keywords: [...CLOSE_KEYWORDS, "discard"],
      run: () => commands.requestClose("dismissed"),
    },
  ];
}

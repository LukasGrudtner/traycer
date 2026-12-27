import { create } from "zustand";
import type { TaskClose } from "@/hooks/tasks/use-task-close";

export interface TaskLifecycleCommands extends Pick<
  TaskClose,
  "state" | "requestClose" | "reopen"
> {
  /** The task they are for. */
  readonly taskId: string;
  readonly enabled: boolean;
  /** Whether they are off because the person may not edit the task. */
  readonly needsEditAccess: boolean;
}

/**
 * What the palette can do to the state of the task in front, `null` for
 * nothing. The palette is outside the organization's provider and the router,
 * so a component inside both works this out and leaves it here.
 */
export const useTaskLifecycleCommandStore = create<{
  readonly commands: TaskLifecycleCommands | null;
}>()(() => ({ commands: null }));

import { useId, type ReactNode } from "react";
import { Check, RotateCcw, X, type LucideIcon } from "lucide-react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useTaskLifecycle } from "@/hooks/organization/use-task-lifecycle";
import type { TaskCloseIntent } from "@/hooks/organization/use-task-lifecycle";
import { useTaskClose, type TaskClose } from "@/hooks/tasks/use-task-close";
import {
  TASK_CLOSE_ACTION,
  TASK_REOPEN_ACTION,
} from "@/lib/tasks/task-lifecycle-text";

const CLOSE_ENTRIES: readonly {
  readonly intent: TaskCloseIntent;
  readonly icon: LucideIcon;
}[] = [
  { intent: "done", icon: Check },
  { intent: "dismissed", icon: X },
];

interface TaskLifecycleMenuItemsProps {
  readonly taskId: string;
  readonly title: string;
  /** False while the person's role in the task isn't known yet. */
  readonly canEdit: boolean;
  readonly dropdown: boolean;
}

/** The entries that close or reopen a task, and none where it has no state. */
export function TaskLifecycleMenuItems(
  props: TaskLifecycleMenuItemsProps,
): ReactNode {
  const { markable } = useTaskLifecycle(props.taskId);
  // Closing and reopening move around the app, so they are only set up where
  // there is something to offer.
  return markable ? <MarkableTaskEntries {...props} /> : null;
}

function MarkableTaskEntries(props: TaskLifecycleMenuItemsProps): ReactNode {
  const task = useTaskClose(props.taskId, props.title);
  return (
    <TaskLifecycleEntries
      task={task}
      canEdit={props.canEdit}
      dropdown={props.dropdown}
      descriptions={null}
    />
  );
}

/**
 * The entries alone, for a menu that already holds the task's state. They are
 * off until the task can be changed, which passes by itself.
 */
export function TaskLifecycleEntries(props: {
  readonly task: TaskClose;
  readonly canEdit: boolean;
  readonly dropdown: boolean;
  /** A second line for each way of closing, where the menu explains them. */
  readonly descriptions: Readonly<Record<TaskCloseIntent, string>> | null;
}): ReactNode {
  const { task, canEdit, dropdown, descriptions } = props;
  const shared = {
    dropdown,
    disabled: !canEdit || !task.loaded || !task.canChange,
    pending: task.pending,
  };
  return task.state === "open" ? (
    CLOSE_ENTRIES.map(({ intent, icon }) => (
      <LifecycleEntry
        key={intent}
        {...shared}
        icon={icon}
        label={TASK_CLOSE_ACTION[intent]}
        description={descriptions?.[intent] ?? null}
        onSelect={() => task.requestClose(intent)}
      />
    ))
  ) : (
    <LifecycleEntry
      {...shared}
      icon={RotateCcw}
      label={TASK_REOPEN_ACTION}
      description={null}
      onSelect={task.reopen}
    />
  );
}

function LifecycleEntry(props: {
  readonly dropdown: boolean;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly description: string | null;
  readonly onSelect: () => void;
}): ReactNode {
  const { description, icon: Icon } = props;
  const descriptionId = useId();
  const MenuItem = props.dropdown ? DropdownMenuItem : ContextMenuItem;
  return (
    <MenuItem
      disabled={props.disabled}
      aria-describedby={description === null ? undefined : descriptionId}
      onSelect={props.onSelect}
    >
      {props.pending ? (
        <AgentSpinningDots
          className="min-w-4"
          testId="task-lifecycle-pending"
          variant="dots"
        />
      ) : (
        <Icon />
      )}
      {description === null ? (
        props.label
      ) : (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">{props.label}</span>
          {/* Kept out of the entry's name, and read after it. */}
          <span
            id={descriptionId}
            aria-hidden
            className="text-ui-xs text-muted-foreground"
          >
            {description}
          </span>
        </span>
      )}
    </MenuItem>
  );
}

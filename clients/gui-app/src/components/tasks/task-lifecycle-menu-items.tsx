import { useId, type ReactNode } from "react";
import { Check, RotateCcw, X, type LucideIcon } from "lucide-react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { TaskCloseIntent } from "@/hooks/organization/use-task-lifecycle";
import { useTaskClose, type TaskClose } from "@/hooks/tasks/use-task-close";
import { useEpicLocalHome } from "@/lib/epic-selectors";
import {
  TASK_CLOSE_ACTION,
  TASK_NEEDS_EDIT_ACCESS,
  TASK_REOPEN_ACTION,
} from "@/lib/tasks/task-lifecycle-text";

const CLOSE_ENTRIES: readonly {
  readonly intent: TaskCloseIntent;
  readonly icon: LucideIcon;
}[] = [
  { intent: "done", icon: Check },
  { intent: "dismissed", icon: X },
];

/** The entries that close or reopen a task, and none where it has no state. */
export function TaskLifecycleMenuItems(props: {
  readonly taskId: string;
  readonly title: string;
  readonly canEdit: boolean;
  /** Whether `canEdit` is an answer yet, or false for want of one. */
  readonly roleKnown: boolean;
  /** What the menu's host knows of a task with no open session. */
  readonly localHomed: boolean;
  readonly dropdown: boolean;
  /** Called just before the task is reopened, for a window that has to go first. */
  readonly onReopen: (() => void) | null;
}): ReactNode {
  const localHome = useEpicLocalHome(props.taskId, props.localHomed);
  const task = useTaskClose(props.taskId, props.title);
  if (localHome || !task.markable) return null;
  return (
    <TaskLifecycleEntries
      task={task}
      canEdit={props.canEdit}
      roleKnown={props.roleKnown}
      dropdown={props.dropdown}
      descriptions={null}
      onReopen={props.onReopen}
    />
  );
}

/**
 * The entries alone, for a menu that already holds the task's state. Without
 * edit access they say so; any other reason they are off passes by itself.
 */
export function TaskLifecycleEntries(props: {
  readonly task: TaskClose;
  readonly canEdit: boolean;
  readonly roleKnown: boolean;
  readonly dropdown: boolean;
  /** A second line for each way of closing, where the menu explains them. */
  readonly descriptions: Readonly<Record<TaskCloseIntent, string>> | null;
  readonly onReopen: (() => void) | null;
}): ReactNode {
  const { task, canEdit, roleKnown, dropdown, descriptions, onReopen } = props;
  const needsAccessId = useId();
  const ready = task.loaded && task.canChange;
  const needsAccess = !canEdit && roleKnown && ready;
  const shared = {
    dropdown,
    disabled: !canEdit || !ready,
    pending: task.pending,
    disabledReasonId: needsAccess ? needsAccessId : null,
  };
  return (
    <>
      {task.state === "open" ? (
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
          onSelect={() => {
            onReopen?.();
            task.reopen();
          }}
        />
      )}
      {needsAccess ? (
        // Wraps to the menu's width instead of setting it.
        <p
          id={needsAccessId}
          className="w-0 min-w-full px-1.5 pb-1 text-ui-xs text-muted-foreground"
        >
          {TASK_NEEDS_EDIT_ACCESS}
        </p>
      ) : null}
    </>
  );
}

function LifecycleEntry(props: {
  readonly dropdown: boolean;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly disabledReasonId: string | null;
  readonly icon: LucideIcon;
  readonly label: string;
  readonly description: string | null;
  readonly onSelect: () => void;
}): ReactNode {
  const { description, icon: Icon } = props;
  const descriptionId = useId();
  const MenuItem = props.dropdown ? DropdownMenuItem : ContextMenuItem;
  const describedBy = [
    description === null ? null : descriptionId,
    props.disabledReasonId,
  ].filter((id) => id !== null);
  return (
    <MenuItem
      disabled={props.disabled}
      aria-describedby={
        describedBy.length === 0 ? undefined : describedBy.join(" ")
      }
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

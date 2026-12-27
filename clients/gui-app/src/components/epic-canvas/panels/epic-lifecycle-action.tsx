import type { ReactNode } from "react";
import {
  ChevronDown,
  Circle,
  CircleCheck,
  CircleX,
  type LucideIcon,
} from "lucide-react";
import { StatusRowChromeBoundary } from "@/components/epic-canvas/panels/status-row-chrome-boundary";
import { TaskLifecycleEntries } from "@/components/tasks/task-lifecycle-menu-items";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOrganization } from "@/hooks/organization/organization-context";
import type {
  TaskCloseIntent,
  TaskLifecycle,
} from "@/hooks/organization/use-task-lifecycle";
import { useTaskClose } from "@/hooks/tasks/use-task-close";
import { isEditableRole } from "@/lib/epic-permissions";
import { useEpicPermissionRole } from "@/lib/epic-selectors";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";

const STATES: Readonly<
  Record<TaskLifecycle, { readonly label: string; readonly icon: LucideIcon }>
> = {
  open: { label: "Open", icon: Circle },
  done: { label: "Done", icon: CircleCheck },
  dismissed: { label: "Dismissed", icon: CircleX },
};

const CLOSE_DESCRIPTIONS: Readonly<Record<TaskCloseIntent, string>> = {
  done: "The work is finished. Its tabs close.",
  dismissed: "You won't use it. Its tabs close.",
};

/**
 * The task's state in the status row, and the menu that changes it. Reads the
 * open session, so it is mounted only once there is one.
 */
export function EpicLifecycleAction(props: {
  readonly epicId: string;
  readonly tabId: string;
}): ReactNode {
  return (
    <StatusRowChromeBoundary label="task state">
      <EpicLifecycleActionBody epicId={props.epicId} tabId={props.tabId} />
    </StatusRowChromeBoundary>
  );
}

function EpicLifecycleActionBody(props: {
  readonly epicId: string;
  readonly tabId: string;
}): ReactNode {
  const view = useOrganization()?.view;
  // A closed task would read "Open" until its labels arrive.
  if (view === undefined) return null;
  return <EpicLifecycleMenu epicId={props.epicId} tabId={props.tabId} />;
}

function EpicLifecycleMenu(props: {
  readonly epicId: string;
  readonly tabId: string;
}): ReactNode {
  const { epicId, tabId } = props;
  const tabName = useEpicCanvasStore((s) => {
    const tab = s.tabsById[tabId];
    return tab?.epicId === epicId ? tab.name : "";
  });
  const canEdit = isEditableRole(useEpicPermissionRole());
  const task = useTaskClose(epicId, tabName);
  if (!task.markable) return null;
  const { label, icon: StateIcon } = STATES[task.state];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="muted"
          size="xs"
          disabled={task.pending}
          aria-label={`Task state: ${label}`}
          data-testid="epic-lifecycle-action"
        >
          {task.pending ? (
            <AgentSpinningDots
              className={undefined}
              testId="epic-lifecycle-pending"
              variant="dots"
            />
          ) : (
            <StateIcon />
          )}
          {label}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(90vw,18rem)]">
        <TaskLifecycleEntries
          task={task}
          canEdit={canEdit}
          dropdown
          descriptions={CLOSE_DESCRIPTIONS}
          onReopen={null}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

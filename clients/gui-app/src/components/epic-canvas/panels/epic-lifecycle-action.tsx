import type { ReactNode } from "react";
import { CircleCheck, CircleX, type LucideIcon } from "lucide-react";
import { StatusRowChromeBoundary } from "@/components/epic-canvas/panels/status-row-chrome-boundary";
import { TaskLifecycleEntries } from "@/components/tasks/task-lifecycle-menu-items";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TooltipWrapper } from "@/components/ui/tooltip-wrapper";
import { useOrganization } from "@/hooks/organization/organization-context";
import type { TaskCloseIntent } from "@/hooks/organization/use-task-lifecycle";
import { useTaskClose, type TaskClose } from "@/hooks/tasks/use-task-close";
import { isEditableRole } from "@/lib/epic-permissions";
import { useEpicPermissionRole } from "@/lib/epic-selectors";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";

const CLOSED_STATES: Readonly<
  Record<TaskCloseIntent, { readonly label: string; readonly icon: LucideIcon }>
> = {
  done: { label: "Done", icon: CircleCheck },
  dismissed: { label: "Dismissed", icon: CircleX },
};

const CLOSE_DESCRIPTIONS: Readonly<Record<TaskCloseIntent, string>> = {
  done: "The work is finished. Its tabs close.",
  dismissed: "You won't use it. Its tabs close.",
};

interface EpicLifecycleProps {
  readonly epicId: string;
  readonly tabId: string;
}

/**
 * A closed task's state beside the task panel's "…", with the way to reopen
 * it. An open task draws nothing, so its title keeps the row. Reads the open
 * session, so it is mounted only once there is one.
 */
export function EpicLifecycleAction(props: EpicLifecycleProps): ReactNode {
  // Closing and reopening move around the app, so they are only set up for an
  // account that can mark tasks.
  return useOrganization() === null ? null : (
    <StatusRowChromeBoundary label="task state">
      <ClosedTaskMenu epicId={props.epicId} tabId={props.tabId} />
    </StatusRowChromeBoundary>
  );
}

function ClosedTaskMenu(props: EpicLifecycleProps): ReactNode {
  const { task, canEdit } = useEpicTaskClose(props.epicId, props.tabId);
  if (!task.markable || task.state === "open") return null;
  const { label, icon: StateIcon } = CLOSED_STATES[task.state];
  return (
    <DropdownMenu>
      <TooltipWrapper
        label={label}
        side="bottom"
        sideOffset={undefined}
        align={undefined}
      >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="muted"
            size="icon-sm"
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
          </Button>
        </DropdownMenuTrigger>
      </TooltipWrapper>
      <DropdownMenuContent align="end" className="w-max max-w-64">
        <TaskLifecycleEntries
          task={task}
          canEdit={canEdit}
          dropdown
          descriptions={null}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The entries of the task panel's "…" that close or reopen its task. */
export function EpicLifecycleMenuItems(props: EpicLifecycleProps): ReactNode {
  return useOrganization() === null ? null : (
    <EpicLifecycleGroup epicId={props.epicId} tabId={props.tabId} />
  );
}

function EpicLifecycleGroup(props: EpicLifecycleProps): ReactNode {
  const { task, canEdit } = useEpicTaskClose(props.epicId, props.tabId);
  if (!task.markable) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <TaskLifecycleEntries
        task={task}
        canEdit={canEdit}
        dropdown
        descriptions={CLOSE_DESCRIPTIONS}
      />
    </>
  );
}

function useEpicTaskClose(
  epicId: string,
  tabId: string,
): {
  readonly task: TaskClose;
  readonly canEdit: boolean;
} {
  const tabName = useEpicCanvasStore((s) => {
    const tab = s.tabsById[tabId];
    return tab?.epicId === epicId ? tab.name : "";
  });
  const role = useEpicPermissionRole();
  const task = useTaskClose(epicId, tabName);
  return { task, canEdit: isEditableRole(role) };
}

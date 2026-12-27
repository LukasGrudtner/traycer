import { useLayoutEffect, type ReactNode } from "react";
import { useTaskClose } from "@/hooks/tasks/use-task-close";
import { isEditableRole } from "@/lib/epic-permissions";
import {
  useRegisteredEpicPermissionRole,
  useRegisteredEpicTitle,
} from "@/lib/epic-selectors";
import { useCommandPaletteStore } from "@/stores/command-palette/command-palette-store";
import { useTaskLifecycleCommandStore } from "@/stores/command-palette/task-lifecycle-command-store";
import { useActiveEpicId } from "@/stores/epics/canvas/store";

/** Hands the open palette what it can do to the state of the task in front. */
export function TaskLifecycleCommandHost(): ReactNode {
  const paletteOpen = useCommandPaletteStore((state) => state.open);
  const taskId = useActiveEpicId();
  return paletteOpen && taskId !== null ? (
    <TaskLifecycleCommandPublisher taskId={taskId} />
  ) : null;
}

function TaskLifecycleCommandPublisher(props: {
  readonly taskId: string;
}): null {
  const { taskId } = props;
  const title = useRegisteredEpicTitle(taskId) ?? "";
  const role = useRegisteredEpicPermissionRole(taskId);
  const { state, markable, loaded, canChange, requestClose, reopen } =
    useTaskClose(taskId, title);
  // A closed task would offer to be closed again until its labels arrive.
  const listed = markable && loaded;
  const canEdit = isEditableRole(role);
  const enabled = canEdit && canChange;
  // With no role yet, what the person may do isn't known.
  const needsEditAccess = !canEdit && role !== null && canChange;
  useLayoutEffect(() => {
    if (!listed) return;
    useTaskLifecycleCommandStore.setState({
      commands: {
        taskId,
        state,
        enabled,
        needsEditAccess,
        requestClose,
        reopen,
      },
    });
    return () => useTaskLifecycleCommandStore.setState({ commands: null });
  }, [listed, taskId, state, enabled, needsEditAccess, requestClose, reopen]);
  return null;
}

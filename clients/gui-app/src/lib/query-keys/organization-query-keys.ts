import { hostQueryKeys } from "./host-query-keys";
import type { HostRpcRegistry } from "@traycer/protocol/host/index";
export const organizationKeys = {
  view: (hostId: string | null, userId: string | null) =>
    [
      ...hostQueryKeys.method<HostRpcRegistry, "organization.read">(
        hostId,
        "organization.read",
        { taskIds: [] },
      ),
      userId,
    ] as const,
  command: () => ["organization", "command"] as const,
  taskLabelsReady: (
    hostId: string | null,
    userId: string | null,
    taskId: string,
  ) => ["organization", "task-labels-ready", hostId, userId, taskId] as const,
  /** A one-off read of what the host holds now, outside the live view. */
  read: () => ["organization", "read"] as const,
  /** A task marked done, dismissed or reopened. */
  taskLifecycle: () => ["organization", "workflow", "task-lifecycle"] as const,
  workflow: (control: "save-label" | "toggle-label" | "delete-label") =>
    ["organization", "workflow", control] as const,
  /**
   * One label ticked on or off one task: the Labels panel reads whether it
   * is on its way, even after the row that sent it went and came back.
   */
  labelToggle: (taskId: string, ownerId: string, labelId: string) =>
    [
      "organization",
      "workflow",
      "toggle-label",
      taskId,
      ownerId,
      labelId,
    ] as const,
};

import { useCallback } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useEpicDeleteInFlightReader } from "@/hooks/epic/use-epic-batch-delete-mutation";
import { useEffectiveHostId } from "@/hooks/host/use-effective-host-id";
import { routeNotificationForHost } from "@/lib/notifications";
import type { ProjectMainChat } from "@/lib/projects/project-model";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";

/**
 * Focuses the chat's tile if one is open, else opens its task on it: a main
 * chat, or the chat of a task it started.
 */
export function useOpenProjectMainChat(): (
  mainChat: Pick<ProjectMainChat, "taskId" | "chatId" | "hostId">,
) => void {
  const navigate = useNavigate();
  const effectiveHostId = useEffectiveHostId();
  const isEpicDeleteInFlight = useEpicDeleteInFlightReader();
  return useCallback(
    (mainChat: Pick<ProjectMainChat, "taskId" | "chatId" | "hostId">) => {
      if (isEpicDeleteInFlight(mainChat.taskId)) return;
      useProjectSurfaceStore.getState().closeProjectPage();
      routeNotificationForHost(
        navigate,
        {
          kind: "chat",
          epicId: mainChat.taskId,
          chatId: mainChat.chatId,
          hostId: mainChat.hostId,
          messageId: undefined,
          eventId: undefined,
        },
        Date.now(),
        { originHostId: mainChat.hostId, effectiveHostId },
      );
    },
    [navigate, effectiveHostId, isEpicDeleteInFlight],
  );
}

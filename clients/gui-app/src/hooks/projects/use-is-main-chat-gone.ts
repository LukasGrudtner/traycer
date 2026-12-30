import { useCallback } from "react";
import {
  isConfirmedAbsentTaskContext,
  type TaskContextResult,
} from "@traycer/protocol/host/epic/unary-schemas";
import { useEffectiveHostId } from "@/hooks/host/use-effective-host-id";
import type { ProjectMainChat } from "@/lib/projects/project-model";

/**
 * Whether a main chat's task is gone, going by what the current computer
 * answers about it. Its word counts only for a chat of its own: a task it
 * reports absent can still be on the computer that holds the chat.
 */
export function useIsMainChatGone(): (
  mainChat: ProjectMainChat,
  resolution: TaskContextResult | undefined,
) => boolean {
  const askedHostId = useEffectiveHostId();
  return useCallback(
    (mainChat: ProjectMainChat, resolution: TaskContextResult | undefined) =>
      mainChat.hostId === askedHostId &&
      isConfirmedAbsentTaskContext(resolution),
    [askedHostId],
  );
}

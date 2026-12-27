import { useEffect, type ReactNode } from "react";
import { useHostBinding } from "@/lib/host";
import { resolveNamedHostClient } from "@/lib/host/binding-host-client";
import { subscribeChatTurnCompletions } from "@/lib/chats/chat-turn-completions";
import { getChatSessionRegistry } from "@/lib/registries/chat-session-registry";
import { createSummaryWriter } from "@/lib/session-summary/summary-writer";
import { useLastRequestStore } from "@/stores/session-summary/last-request-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

/**
 * Keeps the written session summaries up to date while the setting is on: when
 * the person sends a request, and when its turn ends. Only the window that
 * holds the request's chat asks, so windows do not each write the same one.
 */
export function SessionSummaryWriterBridge(): ReactNode {
  const binding = useHostBinding();
  const enabled = useSettingsStore((state) => state.sessionSummariesEnabled);

  useEffect(() => {
    if (!enabled) return;
    const registry = getChatSessionRegistry();
    const writer = createSummaryWriter((hostId) =>
      resolveNamedHostClient(binding, hostId),
    );
    const requestOf = (taskId: string) => {
      const { byTaskId } = useLastRequestStore.getState();
      return Object.hasOwn(byTaskId, taskId) ? byTaskId[taskId].request : null;
    };
    const writeMissing = (): void => {
      for (const { epicId, chatId } of registry.listHandles()) {
        if (requestOf(epicId)?.chatId === chatId) writer.writeMissing(epicId);
      }
    };
    const unsubscribes = [
      useLastRequestStore.subscribe(writeMissing),
      registry.subscribe(writeMissing),
      subscribeChatTurnCompletions(({ epicId, chatId }) => {
        if (requestOf(epicId)?.chatId === chatId) writer.rewrite(epicId);
      }),
    ];
    writeMissing();
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
      writer.dispose();
    };
  }, [binding, enabled]);

  return null;
}

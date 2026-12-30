import type { OpenContentBlock } from "@traycer/protocol/host/agent/gui/open-harness-wire";
import { carriesMainChatRole } from "@/lib/composer/added-blocks";
import { queueWithDrainingPrompts } from "@/stores/chats/chat-effective-queue";
import {
  isWindowedTranscript,
  type ChatSessionState,
} from "@/stores/chats/chat-session-store";
import { holdsEveryRecordFrom } from "@/stores/chats/transcript-window";

export type ChatRoleState = Pick<
  ChatSessionState,
  | "messages"
  | "liveAssistantMessage"
  | "pendingUserMessages"
  | "queue"
  | "drainingQueueItems"
  | "pendingActions"
  | "transcriptWindow"
  | "transcriptDerived"
>;

/**
 * Whether the chat's agent still has its role: a message carrying it is on its
 * way, or is in the transcript with no completed compaction after it. A windowed
 * transcript answers only while it holds everything since that message, so what
 * cannot be seen counts as lost and the role is sent again.
 */
export function mainChatRoleIsInPlace(state: ChatRoleState): boolean {
  // A queued message being cancelled will not reach the agent.
  const cancelling = new Set(
    Object.values(state.pendingActions)
      .filter((pending) => pending.action === "queueCancel")
      .map((pending) => pending.queueItemId),
  );
  const onItsWay =
    state.pendingUserMessages.some((message) =>
      carriesMainChatRole(message.content),
    ) ||
    queueWithDrainingPrompts(state).items.some(
      (item) =>
        item.kind === "prompt" &&
        !cancelling.has(item.queueItemId) &&
        carriesMainChatRole(item.message.content),
    );
  if (onItsWay) return true;
  if (hasCompletedCompaction(state.liveAssistantMessage?.blocks ?? [])) {
    return false;
  }
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index];
    if (message.role === "assistant") {
      if (hasCompletedCompaction(message.blocks)) return false;
      continue;
    }
    if (!carriesMainChatRole(message.message.content)) continue;
    return (
      !isWindowedTranscript(state) ||
      holdsEveryRecordFrom(state.transcriptWindow, message.messageId)
    );
  }
  return false;
}

function hasCompletedCompaction(
  blocks: ReadonlyArray<OpenContentBlock>,
): boolean {
  return blocks.some(
    (block) =>
      block.type === "compaction" &&
      block.status === "completed" &&
      !block.notApplied,
  );
}

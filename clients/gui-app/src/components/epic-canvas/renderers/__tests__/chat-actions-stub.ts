import { vi } from "vitest";
import type { ChatActions } from "@/hooks/chats/use-chat-actions";

/**
 * Every chat action as a spy, with the edit send supplied by the case. All
 * members are present and typed, so a newly added action fails the type-check.
 */
export function chatActionsStub(
  editUserMessage: ChatActions["editUserMessage"],
): ChatActions {
  return {
    sendMessage: vi.fn(),
    deleteMessageSuffix: vi.fn(),
    editUserMessage,
    revertFileChanges: vi.fn(),
    stopTurn: vi.fn(),
    stopBackgroundItem: vi.fn(),
    stopAllBackgroundItems: vi.fn(),
    stopBackgroundSession: vi.fn(),
    pauseQueue: vi.fn(),
    resumeQueue: vi.fn(),
    queueEdit: vi.fn(),
    queueSettingsUpdate: vi.fn(),
    submitQueueEdit: vi.fn(),
    checkSendDelivery: vi.fn(),
    restampQueuedItemSettings: vi.fn(),
    updateActivePermissionMode: vi.fn(),
    updateActiveProfile: vi.fn(),
    queueCancel: vi.fn(),
    queueReorder: vi.fn(),
    queueSteerNow: vi.fn(),
    queueAbortSteer: vi.fn(),
    approvalDecision: vi.fn(),
    fileEditApprovalDecision: vi.fn(),
    restoreCheckpoint: vi.fn(),
    interviewAnswer: vi.fn(),
    interviewSkip: vi.fn(),
    interviewDeliveryRetry: vi.fn(),
    ackFailedSendRestoration: vi.fn(),
    ackAcceptedAction: vi.fn(),
    takeSetupFailedRestoration: vi.fn(),
    messageDeliveryRestored: vi.fn(),
  };
}

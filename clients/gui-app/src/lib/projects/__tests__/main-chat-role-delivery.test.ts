import { describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import type { Message } from "@traycer/protocol/persistence/epic/schemas";
import type { ChatLoadRangeRequest } from "@traycer/protocol/host/agent/gui/subscribe-windowed";
import type { ChatStreamCallbacks } from "@traycer-clients/shared/host-transport/chat-stream-client";
import { withMainChatRoleBlock } from "@/lib/composer/added-blocks";
import { buildMainChatRoleBlock } from "@/lib/projects/main-chat-role";
import { mainChatRoleIsInPlace } from "@/lib/projects/main-chat-role-delivery";
import { createChatSessionStore } from "@/stores/chats/chat-session-store";
import { IMMEDIATE_STREAM_FLUSH_COORDINATOR } from "@/stores/chats/stream-flush-coordinator";
import { CHAT_STORE_TEST_ENVIRONMENT } from "@/stores/chats/test-support/chat-store-test-environment";
import { projectFixture } from "./project-fixtures";

const EPIC_ID = "epic-main";
const CHAT_ID = "chat-main";
const OWNER_ID = "owner-main";

const TYPED: JsonContent = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "plan it" }] },
  ],
};
const WITH_ROLE = withMainChatRoleBlock(
  TYPED,
  buildMainChatRoleBlock({
    project: projectFixture({}),
    agentId: CHAT_ID,
    labelNames: [],
    folderNames: [],
  }),
);

function userMessage(messageId: string, content: JsonContent): Message {
  return {
    role: "user",
    messageId,
    sender: { type: "user", userId: OWNER_ID },
    message: { kind: "user", content, browserAnnotations: [] },
    timestamp: 1,
    sessionAnchor: null,
  };
}

/**
 * A real chat session store holding rows 20..39 of 40, with `tail` as the
 * messages among them. Only the stream client is a double.
 */
function windowedSession(tail: Message[]) {
  const rangeRequests: ChatLoadRangeRequest[] = [];
  let callbacks: ChatStreamCallbacks | null = null;
  const handle = createChatSessionStore({
    environment: CHAT_STORE_TEST_ENVIRONMENT,
    hostId: "host-main",
    epicId: EPIC_ID,
    chatId: CHAT_ID,
    userId: OWNER_ID,
    onAuthError: null,
    onProviderAuthError: null,
    wakeTransport: null,
    streamFlushCoordinator: IMMEDIATE_STREAM_FLUSH_COORDINATOR,
    streamClientFactory: (_epicId, _chatId, nextCallbacks) => {
      callbacks = nextCallbacks;
      return {
        sendAction: () => undefined,
        sameTurnSteeringProtocolSupported: () => true,
        draftBlobBridgeSupported: () => true,
        requestTranscriptRange: (request) => {
          rangeRequests.push(request);
        },
        requestResnapshot: () => undefined,
        heldRecordsLine: () => null,
        close: () => undefined,
      };
    },
  });
  const live = (): ChatStreamCallbacks => {
    if (callbacks === null) throw new Error("Expected callbacks");
    return callbacks;
  };
  live().onWindowedSnapshot({
    kind: "snapshot",
    hasBinaryPayload: false,
    epicId: EPIC_ID,
    chatId: CHAT_ID,
    snapshot: {
      chat: {
        id: CHAT_ID,
        parentId: null,
        userId: OWNER_ID,
        hostId: "host-main",
        title: "Main chat",
        createdAt: 1,
        updatedAt: 1,
        isTitleEditedByUser: false,
        settings: null,
        archivedAt: null,
        activeSessionChain: null,
        claudePendingWakes: [],
        pinnedUserProviderHandle: null,
      },
      access: { role: "owner", ownerUserId: OWNER_ID, canAct: true },
      queue: { status: "idle", items: [] },
      runStatus: "idle",
      activeTurn: null,
      pendingApprovals: [],
      pendingRequests: [],
      pendingInterviews: [],
      worktreeBinding: null,
      missingWorktreePaths: [],
      pendingFileEditApprovals: [],
      accumulatedFileChangeCount: 0,
      managedCommands: [],
      heldUpdates: [],
      portForwards: [],
      transcriptEpoch: 1,
      rowCount: 40,
      indexRevision: null,
      tail: { fromOrdinal: 20, messages: tail, events: [] },
      derived: {
        latestAssistantUsage: null,
        pinnedTodo: null,
        pinnedTaskTodoItems: [],
        latestForkableAssistantMessageId: null,
        restorableSetupInterruption: null,
        interviewAnswerability: [],
        latestAssistantAuthFailureTurnKey: null,
        setupCardWindows: [],
      },
    },
  });
  return { handle, rangeRequests, callbacks: live };
}

describe("mainChatRoleIsInPlace over a windowed transcript", () => {
  it("counts a role it holds everything since", () => {
    const session = windowedSession([userMessage("m-role", WITH_ROLE)]);
    try {
      expect(mainChatRoleIsInPlace(session.handle.store.getState())).toBe(true);
    } finally {
      session.handle.dispose();
    }
  });

  it("counts a role it does not hold at all as lost", () => {
    const session = windowedSession([userMessage("m-later", TYPED)]);
    try {
      expect(mainChatRoleIsInPlace(session.handle.store.getState())).toBe(
        false,
      );
    } finally {
      session.handle.dispose();
    }
  });

  it("counts a loaded role with unloaded rows after it as lost", () => {
    const session = windowedSession([userMessage("m-later", TYPED)]);
    try {
      const store = session.handle.store;
      store
        .getState()
        .reportVisibleTranscriptRange({ fromOrdinal: 30, toOrdinal: 40 });
      store.getState().requestFindReadOrdinal(5);
      session.callbacks().onRange({
        kind: "range",
        hasBinaryPayload: false,
        epicId: EPIC_ID,
        chatId: CHAT_ID,
        range: {
          requestId: session.rangeRequests[0].requestId,
          epoch: 1,
          fromOrdinal: 5,
          rowIds: ["row-5"],
          messages: [userMessage("m-role", WITH_ROLE)],
          events: [],
          rowContext: {},
          reachedStart: false,
          reachedEnd: false,
        },
      });

      // Loaded, so only the gap after it can be what answers.
      expect(
        store.getState().messages.map((message) => message.messageId),
      ).toContain("m-role");
      expect(mainChatRoleIsInPlace(store.getState())).toBe(false);
    } finally {
      session.handle.dispose();
    }
  });
});

/**
 * Which message counts as the person's last request, read from a real chat
 * session: their newest one in any chat of the task, until it is undone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenMessage } from "@traycer/protocol/host/agent/gui/open-harness-wire";
import type { RowSkeletonEntry } from "@traycer/protocol/persistence/chat-transcript/row-skeleton";
import type { ChatStreamCallbacks } from "@traycer-clients/shared/host-transport/chat-stream-client";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  createChatSessionStore,
  type ChatSessionStoreHandle,
} from "@/stores/chats/chat-session-store";
import { IMMEDIATE_STREAM_FLUSH_COORDINATOR } from "@/stores/chats/stream-flush-coordinator";
import { CHAT_STORE_TEST_ENVIRONMENT } from "@/stores/chats/test-support/chat-store-test-environment";
import { emptyTranscriptWindow } from "@/stores/chats/transcript-window";
import {
  recordLastRequests,
  requestWithdrawn,
  type RequestTranscript,
} from "@/stores/session-summary/last-request-recorder";
import {
  useLastRequestStore,
  type LastRequest,
} from "@/stores/session-summary/last-request-store";

const EPIC_ID = "epic-1";
const HOST_ID = "host-1";
const VIEWER = "user-1";

type AcceptedMessage = Parameters<
  ChatStreamCallbacks["onMessageAccepted"]
>[0]["message"];
type AcceptedUserMessage = Extract<AcceptedMessage, { role: "user" }>;

const handles: ChatSessionStoreHandle[] = [];

function openChat(chatId: string): {
  readonly receive: (message: AcceptedMessage) => void;
  readonly reload: () => void;
} {
  let callbacks: ChatStreamCallbacks | null = null;
  const handle = createChatSessionStore({
    environment: CHAT_STORE_TEST_ENVIRONMENT,
    hostId: HOST_ID,
    epicId: EPIC_ID,
    chatId,
    userId: VIEWER,
    onAuthError: null,
    onProviderAuthError: null,
    wakeTransport: null,
    streamFlushCoordinator: IMMEDIATE_STREAM_FLUSH_COORDINATOR,
    streamClientFactory: (_epicId, _chatId, nextCallbacks) => {
      callbacks = nextCallbacks;
      return {
        sendAction: () => undefined,
        sameTurnSteeringProtocolSupported: () => true,
        draftBlobBridgeSupported: () => false,
        requestTranscriptRange: () => undefined,
        requestResnapshot: () => undefined,
        close: () => undefined,
      };
    },
  });
  handles.push(handle);
  recordLastRequests(handle, HOST_ID);
  const stream = (): ChatStreamCallbacks => {
    if (callbacks === null) throw new Error("Expected callbacks");
    return callbacks;
  };
  const reload = (): void => {
    stream().onConnectionStatus("open", null, null, null);
    stream().onSnapshot({
      kind: "snapshot",
      hasBinaryPayload: false,
      epicId: EPIC_ID,
      chatId,
      snapshot: {
        chat: {
          id: chatId,
          parentId: null,
          userId: VIEWER,
          hostId: HOST_ID,
          title: "Chat",
          createdAt: 1,
          updatedAt: 1,
          isTitleEditedByUser: false,
          settings: null,
          activeSessionChain: null,
          claudePendingWakes: [],
          messages: [],
          events: [],
          archivedAt: null,
          pinnedUserProviderHandle: null,
          lastDeliveredRolesDigest: null,
        },
        access: { role: "owner", ownerUserId: VIEWER, canAct: true },
        queue: { status: "idle", items: [] },
        runStatus: "idle",
        activeTurn: null,
        pendingApprovals: [],
        pendingInterviews: [],
        worktreeBinding: null,
        missingWorktreePaths: [],
        pendingFileEditApprovals: [],
        accumulatedFileChanges: [],
        managedCommands: [],
        heldUpdates: [],
        portForwards: [],
        pendingFallback: undefined,
        pendingReturn: undefined,
      },
    });
  };
  reload();
  return {
    reload,
    receive: (message) => {
      stream().onMessageAccepted({
        kind: "messageAccepted",
        hasBinaryPayload: false,
        epicId: EPIC_ID,
        chatId,
        message,
      });
    },
  };
}

function said(text: string, at: number): AcceptedUserMessage {
  return {
    role: "user",
    messageId: `m-${at}`,
    sender: { type: "user", userId: VIEWER },
    message: {
      kind: "user",
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      },
      browserAnnotations: [],
    },
    timestamp: at,
    sessionAnchor: null,
  };
}

function recorded(): LastRequest | null {
  const { byTaskId } = useLastRequestStore.getState();
  return Object.hasOwn(byTaskId, EPIC_ID) ? byTaskId[EPIC_ID].request : null;
}

beforeEach(() => {
  localStorage.clear();
  useAuthStore.setState({
    status: "signed-in",
    signedOutCause: null,
    profile: { userId: VIEWER, userName: "P", email: "p@example.com" },
  });
  useLastRequestStore.setState({ byViewer: {}, byTaskId: {} });
});

afterEach(() => {
  for (const handle of handles.splice(0)) handle.dispose();
  useAuthStore.setState({ status: "signed-out", profile: null });
  useLastRequestStore.setState({ byViewer: {}, byTaskId: {} });
});

describe("recordLastRequests", () => {
  it("records a message once the chat takes it", () => {
    openChat("chat-a").receive(said("Fix the export", 10));

    expect(recorded()).toEqual({
      chatId: "chat-a",
      hostId: HOST_ID,
      messageId: "m-10",
      at: 10,
      text: "Fix the export",
    });
  });

  it("keeps the newest across the task's chats", () => {
    const first = openChat("chat-a");
    const second = openChat("chat-b");

    first.receive(said("Newer", 20));
    second.receive(said("Older", 10));
    expect(recorded()?.text).toBe("Newer");

    second.receive(said("Newest", 30));
    expect(recorded()?.text).toBe("Newest");
  });

  it("passes over messages someone else or an agent wrote", () => {
    const chat = openChat("chat-a");
    chat.receive(said("Mine", 10));
    const later = said("", 20);

    chat.receive({
      ...later,
      messageId: "other-person",
      sender: { type: "user", userId: "user-2" },
    });
    chat.receive({
      ...later,
      messageId: "agent",
      sender: {
        type: "agent",
        harnessId: "claude",
        agentId: "agent-1",
        displayName: null,
        reply: { expectsReply: false },
        inReplyTo: null,
      },
      message: {
        kind: "agent",
        content: later.message.content,
        fromAgentId: "agent-1",
        senderTitle: null,
        senderHarnessId: null,
        reply: { expectsReply: false },
      },
    });
    expect(recorded()?.text).toBe("Mine");
  });

  it("falls back to nothing when the chat that holds the request loses it", () => {
    const holder = openChat("chat-a");
    const other = openChat("chat-b");
    holder.receive(said("Undone later", 10));

    other.reload();
    expect(recorded()?.text).toBe("Undone later");

    holder.reload();
    expect(recorded()).toBeNull();
  });

  it("writes nothing while a reply streams", () => {
    openChat("chat-a").receive(said("Fix the export", 10));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const store = handles[0].store;

    // Each streamed token republishes the transcript in a new array.
    for (let token = 0; token < 5; token += 1) {
      store.setState((state) => ({ messages: [...state.messages] }));
    }

    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});

describe("requestWithdrawn on a partly loaded chat", () => {
  const request = { messageId: "m-10", at: 10 };

  function row(rowId: string, createdAt: number): RowSkeletonEntry {
    return { rowId, createdAt, role: "user", byteLength: 1, bodyDigest: "d" };
  }

  function transcript(
    skeleton: ReadonlyArray<RowSkeletonEntry>,
    skeletonComplete: boolean,
  ): RequestTranscript {
    const messages: ReadonlyArray<OpenMessage> = [];
    return {
      messages,
      snapshotLoaded: true,
      transcriptDerived: {
        latestAssistantUsage: null,
        pinnedTodo: null,
        pinnedTaskTodoItems: [],
        latestForkableAssistantMessageId: null,
        restorableSetupInterruption: null,
        interviewAnswerability: [],
        latestAssistantAuthFailureTurnKey: null,
        setupCardWindows: [],
      },
      transcriptWindow: {
        ...emptyTranscriptWindow(),
        rowCount: skeleton.length,
        skeleton,
        skeletonComplete,
      },
    };
  }

  it("keeps a request the chat still lists", () => {
    const listed = [row("m-5", 5), row("m-10", 10)];
    expect(requestWithdrawn(transcript(listed, true), request)).toBe(false);
  });

  it("withdraws one the whole list no longer names", () => {
    expect(requestWithdrawn(transcript([row("m-5", 5)], true), request)).toBe(
      true,
    );
  });

  it("waits for the whole list", () => {
    expect(requestWithdrawn(transcript([row("m-5", 5)], false), request)).toBe(
      false,
    );
  });

  it("keeps one that may be listed under its queue item", () => {
    const steered = [row("m-5", 5), row("steer:q-1", 7)];
    expect(requestWithdrawn(transcript(steered, true), request)).toBe(false);
  });
});

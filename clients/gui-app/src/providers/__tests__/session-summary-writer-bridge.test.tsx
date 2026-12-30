/**
 * When a conversation is sent to be summed up: for the chat this window holds,
 * on a new request and at the end of its turn, and never with the setting off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { DesktopStateTestMain } from "@/lib/persist/__tests__/desktop-state-test-bridge";
import { openDesktopPreferences } from "@/lib/persist/preference-storage";
import { getChatSessionRegistry } from "@/lib/registries/chat-session-registry";
import { SessionSummaryWriterBridge } from "@/providers/session-summary-writer-bridge";
import { useAuthStore } from "@/stores/auth/auth-store";
import { createChatSessionStore } from "@/stores/chats/chat-session-store";
import { IMMEDIATE_STREAM_FLUSH_COORDINATOR } from "@/stores/chats/stream-flush-coordinator";
import { CHAT_STORE_TEST_ENVIRONMENT } from "@/stores/chats/test-support/chat-store-test-environment";
import { useLastRequestStore } from "@/stores/task-bots/last-request-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

const host = vi.hoisted(() => ({
  read: [] as string[],
  endTurn: null as
    | ((turn: { readonly epicId: string; readonly chatId: string }) => void)
    | null,
}));

vi.mock("@/lib/host", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useHostBinding: () => null,
}));

vi.mock("@/lib/host/binding-host-client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveNamedHostClient: () => ({
    request: (method: string, params: { readonly epicId: string }) => {
      if (method === "agent.getTranscript") host.read.push(params.epicId);
      return Promise.reject(new Error("not needed"));
    },
  }),
}));

vi.mock("@/lib/chats/chat-turn-completions", () => ({
  subscribeChatTurnCompletions: (onComplete: typeof host.endTurn) => {
    host.endTurn = onComplete;
    return () => {
      host.endTurn = null;
    };
  },
}));

function openChat(epicId: string): void {
  getChatSessionRegistry().acquire(
    { epicId, chatId: "chat-1", hostId: "host-1", scopeKey: "scope" },
    (factoryEpicId, chatId) =>
      createChatSessionStore({
        environment: CHAT_STORE_TEST_ENVIRONMENT,
        hostId: "host-1",
        epicId: factoryEpicId,
        chatId,
        userId: "user-1",
        onAuthError: null,
        onProviderAuthError: null,
        wakeTransport: null,
        streamFlushCoordinator: IMMEDIATE_STREAM_FLUSH_COORDINATOR,
        streamClientFactory: () => ({
          sendAction: () => undefined,
          sameTurnSteeringProtocolSupported: () => true,
          draftBlobBridgeSupported: () => false,
          requestTranscriptRange: () => undefined,
          requestResnapshot: () => undefined,
          heldRecordsLine: () => null,
          close: () => undefined,
        }),
      }),
  );
}

async function send(taskId: string, messageId: string): Promise<void> {
  await act(async () => {
    useLastRequestStore.getState().setRequest(
      taskId,
      {
        chatId: "chat-1",
        hostId: "host-1",
        messageId,
        at: 1,
        text: messageId,
      },
      1,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  host.read = [];
  useAuthStore.setState({
    status: "signed-in",
    signedOutCause: null,
    profile: {
      userId: "user-1",
      userName: "Person",
      email: "person@example.com",
    },
  });
  useLastRequestStore.setState({ byViewer: {}, byTaskId: {} });
  useSettingsStore.setState({ sessionSummariesEnabled: true });
  openChat("open-task");
});

afterEach(() => {
  cleanup();
  getChatSessionRegistry().disposeAll();
  useSettingsStore.setState({ sessionSummariesEnabled: true });
});

describe("the session summary writer bridge", () => {
  it("sends a chat this window holds, once per request and again when its turn ends", async () => {
    render(<SessionSummaryWriterBridge />);
    await send("open-task", "first");
    await send("elsewhere", "first");
    expect(host.read).toEqual(["open-task"]);

    await send("open-task", "second");
    expect(host.read).toHaveLength(2);

    act(() => {
      host.endTurn?.({ epicId: "open-task", chatId: "chat-1" });
      host.endTurn?.({ epicId: "open-task", chatId: "another-chat" });
    });
    expect(host.read).toHaveLength(3);
  });

  it("sends nothing while the setting is off, and starts when it is turned on", async () => {
    useSettingsStore.setState({ sessionSummariesEnabled: false });
    render(<SessionSummaryWriterBridge />);
    await send("open-task", "first");
    expect(host.endTurn).toBeNull();
    expect(host.read).toEqual([]);

    act(() => {
      useSettingsStore.setState({ sessionSummariesEnabled: true });
    });
    expect(host.read).toEqual(["open-task"]);
  });

  // Last: the window's preferences stay desktop-backed once opened.
  it("sends nothing until the person's preferences are read", async () => {
    const main = await DesktopStateTestMain.create();
    try {
      const read = Promise.withResolvers<void>();
      const open = main.bridge.open.bind(main.bridge);
      vi.spyOn(main.bridge, "open").mockImplementation(async (request) => {
        await read.promise;
        return open(request);
      });
      const opening = openDesktopPreferences(main.bridge);
      render(<SessionSummaryWriterBridge />);
      await send("open-task", "first");
      expect(host.read).toEqual([]);

      await act(async () => {
        read.resolve();
        await opening;
      });
      expect(host.read).toEqual(["open-task"]);
    } finally {
      cleanup();
      await main.close();
    }
  });
});

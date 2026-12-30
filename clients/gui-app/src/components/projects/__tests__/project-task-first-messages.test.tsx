/**
 * A started task's first message, delivered with no tab open on the task,
 * through the real chat session registry and store, handoff driver and stores.
 * Only the chat's stream, the host directory and the host client are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import type { ChatStreamCallbacks } from "@traycer-clients/shared/host-transport/chat-stream-client";
import { createAuthenticatedUserFixture } from "@traycer-clients/shared/test-fixtures/authenticated-user";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import type { ChatMessageDeliveryV169 } from "@traycer/protocol/host/agent/gui/message-delivery";
import type { ChatSubscribeClientFrame } from "@traycer/protocol/host/agent/gui/subscribe";
import type { Chat, Message } from "@traycer/protocol/persistence/epic/schemas";

const globalClient = vi.hoisted((): { value: unknown } => ({ value: null }));
const authService = vi.hoisted(() => ({
  revalidateCurrentContext: () => Promise.resolve({ kind: "valid" as const }),
}));
vi.mock("@/lib/host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/host")>()),
  useHostClient: () => globalClient.value,
  useAuthService: () => authService,
}));
vi.mock("@/lib/host/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/host/runtime")>()),
  useHostBinding: () => ({ hostClient: globalClient.value }),
}));
const lookupClient = vi.hoisted((): { value: unknown } => ({ value: null }));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => lookupClient.value,
}));
vi.mock("@/hooks/host/use-host-directory-entry", async () => {
  const { mockLocalHostEntry: entry } =
    await import("@traycer-clients/shared/host-client/mock/mock-host-directory");
  return { useHostDirectoryEntry: () => entry };
});
const unusedOpenTransport = vi.hoisted(() => () => {
  throw new Error("test: the chat stream client is replaced");
});
vi.mock("@/lib/host/use-durable-stream-transport", () => ({
  useDurableStreamTransportFactory: () => unusedOpenTransport,
}));

import { ProjectTaskFirstMessages } from "@/components/projects/project-task-first-messages";
import { hostRpcRegistry, type HostRpcRegistry } from "@/lib/host";
import {
  __setChatStreamClientFactoryForTests,
  disposeAllChatSessions,
  getChatSessionRegistry,
} from "@/lib/registries/chat-session-registry";
import {
  __resetEpicParkingForTests,
  isEpicParked,
  syncEpicParkingOpenTabs,
} from "@/lib/epics/epic-parking";
import { PARK_HIDDEN_EPIC_AFTER_MS } from "@/stores/replica-memory/retention-profile";
import {
  __resetAgentActivityStoreForTests,
  __setHostAgentActivityHealthForTests,
} from "@/stores/agent-activity-store";
import {
  ACCOUNT_ID,
  fakeComputer,
  HOST_ID,
  request,
  resetStartTaskState,
  seedProject,
  signIn,
  start,
  type FakeComputer,
} from "@/lib/projects/__tests__/start-task-fixtures";
import {
  DEFAULT_CHAT_IDLE_TTL_MS,
  MAX_ACTIVE_CHAT_IDLE_DEFER_MS,
} from "@/stores/chats/session-registry";
import { useComposerDraftStore } from "@/stores/composer/composer-draft-store";
import { chatDraftKey } from "@/lib/drafts/chat-draft-address";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import {
  readTaskStart,
  writeTaskStart,
} from "@/stores/projects/project-task-starts-store";

const REQUEST_ID = "main-chat:message-1:0";

const stream: {
  callbacks: ChatStreamCallbacks | null;
  sent: ChatSubscribeClientFrame[];
  /** How many chat streams were opened. */
  opened: number;
} = { callbacks: null, sent: [], opened: 0 };

interface Started {
  readonly taskId: string;
  readonly chatId: string;
  readonly messageId: string;
  readonly clientActionId: string;
}

let computer: FakeComputer;
let started: Started;

beforeEach(async () => {
  resetStartTaskState();
  useInitialChatHandoffStore.getState().resetForTests();
  signIn();
  seedProject({});
  computer = fakeComputer();
  await start(computer, request({}));
  // The task is there unless a case says otherwise.
  computer.task = "exists";
  lookupClient.value = computer.client;
  const create = computer.creates[0];
  const message = create.chat?.initialMessage;
  if (message === null || message === undefined) {
    throw new Error("expected a first message");
  }
  started = {
    taskId: create.epic.id,
    chatId: create.chat?.chatId ?? "",
    messageId: message.messageId,
    clientActionId: message.clientActionId,
  };
  stream.callbacks = null;
  stream.sent = [];
  stream.opened = 0;
  __setChatStreamClientFactoryForTests((_epicId, _chatId, callbacks) => {
    stream.callbacks = callbacks;
    stream.opened += 1;
    return {
      sendAction: (frame) => {
        stream.sent.push(frame);
      },
      sameTurnSteeringProtocolSupported: () => true,
      draftBlobBridgeSupported: () => false,
      requestTranscriptRange: () => undefined,
      requestResnapshot: () => undefined,
      heldRecordsLine: () => null,
      close: () => undefined,
    };
  });
  const client = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    invalidator: { invalidateHostScope: () => undefined },
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => "req-1",
      handlers: {},
    }),
  });
  client.setRequestContext(
    createRequestContextFixture({
      origin: "renderer",
      bearerToken: "tok-1",
      userOverrides: {
        user: { ...createAuthenticatedUserFixture({}).user, id: ACCOUNT_ID },
      },
    }),
  );
  globalClient.value = client;
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  disposeAllChatSessions();
  __setChatStreamClientFactoryForTests(null);
  computer.queryClient.clear();
  globalClient.value = null;
  lookupClient.value = null;
  vi.useRealTimers();
  useInitialChatHandoffStore.getState().resetForTests();
  resetStartTaskState();
});

async function flush(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function mount(): Promise<void> {
  await mountHolders(<ProjectTaskFirstMessages />);
}

async function mountHolders(holders: ReactNode): Promise<void> {
  render(
    <QueryClientProvider client={new QueryClient()}>
      {holders}
    </QueryClientProvider>,
  );
  await flush(0);
}

function callbacks(): ChatStreamCallbacks {
  if (stream.callbacks === null) throw new Error("no chat session");
  return stream.callbacks;
}

function userMessage(): Extract<Message, { readonly role: "user" }> {
  return {
    role: "user",
    messageId: started.messageId,
    sender: { type: "user", userId: ACCOUNT_ID },
    message: {
      kind: "user",
      content: { type: "doc", content: [] },
      browserAnnotations: [],
    },
    timestamp: 1,
    sessionAnchor: null,
  };
}

async function snapshot(input: {
  readonly delivery: ChatMessageDeliveryV169 | null;
  readonly messages: Message[];
}): Promise<void> {
  const chat: Chat = {
    id: started.chatId,
    parentId: null,
    userId: ACCOUNT_ID,
    hostId: HOST_ID,
    title: "Add the export",
    createdAt: 1,
    updatedAt: 1,
    isTitleEditedByUser: false,
    settings: null,
    activeSessionChain: null,
    claudePendingWakes: [],
    messages: input.messages,
    events: [],
    archivedAt: null,
    pinnedUserProviderHandle: null,
  };
  act(() => {
    callbacks().onConnectionStatus("open", null, null, null);
    callbacks().onSnapshot({
      kind: "snapshot",
      hasBinaryPayload: false,
      epicId: started.taskId,
      chatId: started.chatId,
      snapshot: {
        chat,
        access: { role: "owner", ownerUserId: ACCOUNT_ID, canAct: true },
        chatRole: { kind: "bot" },
        accessVerdict: { kind: "allowed" },
        publication: { kind: "published" },
        queue: { status: "idle", items: [] },
        runStatus: "idle",
        activeTurn: null,
        pendingApprovals: [],
        pendingInterviews: [],
        pendingRequests: [],
        worktreeBinding: null,
        missingWorktreePaths: [],
        pendingFileEditApprovals: [],
        accumulatedFileChanges: [],
        managedCommands: [],
        heldUpdates: [],
        portForwards: [],
        messageDelivery: input.delivery,
      },
    });
  });
  await flush(0);
}

async function deliveryChanged(
  delivery: ChatMessageDeliveryV169,
): Promise<void> {
  act(() => {
    callbacks().onMessageDeliveryChanged({
      kind: "messageDeliveryChanged",
      hasBinaryPayload: false,
      epicId: started.taskId,
      chatId: started.chatId,
      delivery,
    });
  });
  await flush(0);
}

function delivery(
  phase: "pending" | "preparing" | "started",
  revision: number,
): ChatMessageDeliveryV169 {
  return {
    messageId: started.messageId,
    revision,
    worktreeIntent: null,
    state:
      phase === "started"
        ? { phase, turnId: "turn-1", assistantMessageId: "reply-1" }
        : { phase },
  };
}

function withdrawn(): ChatMessageDeliveryV169 {
  return {
    messageId: started.messageId,
    revision: 2,
    worktreeIntent: null,
    state: {
      phase: "withdrawn",
      code: "MESSAGE_START_INTERRUPTED",
      reason: "The opening message was not sent.",
      missingHashes: [],
      restore: null,
      restoreClaimed: false,
    },
  };
}

function firstMessage(): string | null {
  const record = readTaskStart(REQUEST_ID)?.start;
  return record?.status === "started" ? record.firstMessage : null;
}

function sends() {
  return stream.sent.filter((frame) => frame.kind === "send");
}

function handoffs() {
  return Object.values(useInitialChatHandoffStore.getState().handoffs);
}

function session() {
  return getChatSessionRegistry().peek(started.taskId, started.chatId, HOST_ID);
}

/** Past the longest an unleased session is kept; a leased one never expires. */
const UNLEASED_LIMIT_MS =
  MAX_ACTIVE_CHAT_IDLE_DEFER_MS + DEFAULT_CHAT_IDLE_TTL_MS;

async function expectReleased(): Promise<void> {
  await flush(UNLEASED_LIMIT_MS);
  expect(session()).toBeNull();
}

describe("a first message the computer does not hold", () => {
  it("is sent once, under the ids the create carried", async () => {
    await mount();
    expect(sends()).toEqual([]);

    await snapshot({ delivery: null, messages: [] });
    await snapshot({ delivery: null, messages: [] });
    await flush(1_000);

    expect(sends()).toEqual([
      expect.objectContaining({
        messageId: started.messageId,
        clientActionId: started.clientActionId,
      }),
    ]);
    expect(firstMessage()).toBe("unconfirmed");

    act(() => {
      callbacks().onActionAck({
        kind: "actionAck",
        hasBinaryPayload: false,
        epicId: started.taskId,
        chatId: started.chatId,
        clientActionId: started.clientActionId,
        action: "send",
        status: "accepted",
        reason: null,
        code: null,
        backgroundStopTaskIds: [],
        token: null,
      });
    });
    act(() => {
      callbacks().onMessageAccepted({
        kind: "messageAccepted",
        hasBinaryPayload: false,
        epicId: started.taskId,
        chatId: started.chatId,
        message: userMessage(),
      });
    });
    await flush(0);
    expect(handoffs()).toEqual([]);

    await deliveryChanged(delivery("started", 2));
    expect(firstMessage()).toBe("confirmed");
    await expectReleased();
  });
});

describe("the task's chat held twice", () => {
  it("still sends the message once", async () => {
    await mountHolders(
      <>
        <ProjectTaskFirstMessages />
        <ProjectTaskFirstMessages />
      </>,
    );

    await snapshot({ delivery: null, messages: [] });
    await flush(1_000);

    expect(sends()).toHaveLength(1);
  });
});

describe("a first message the computer refuses", () => {
  it("is withdrawn into the task's composer, and the session let go", async () => {
    await mount();
    await snapshot({ delivery: null, messages: [] });

    act(() => {
      callbacks().onActionAck({
        kind: "actionAck",
        hasBinaryPayload: false,
        epicId: started.taskId,
        chatId: started.chatId,
        clientActionId: started.clientActionId,
        action: "send",
        status: "rejected",
        reason: "The message could not be sent.",
        code: null,
        backgroundStopTaskIds: [],
        token: null,
      });
    });
    await flush(1_000);

    expect(firstMessage()).toBe("withdrawn");
    expect(handoffs()).toEqual([]);
    expect(
      JSON.stringify(
        useComposerDraftStore.getState().drafts[
          chatDraftKey({ epicId: started.taskId, chatId: started.chatId })
        ]?.content,
      ),
    ).toContain(request({}).brief);
    expect(sends()).toHaveLength(1);
    await expectReleased();
  });
});

describe("a first message the computer holds", () => {
  it.each(["pending", "preparing"] as const)(
    "is not sent while %s, and stays unconfirmed",
    async (phase) => {
      await mount();

      await snapshot({ delivery: delivery(phase, 1), messages: [] });
      await flush(1_000);

      expect(sends()).toEqual([]);
      expect(handoffs()).toEqual([]);
      expect(firstMessage()).toBe("unconfirmed");
      await flush(UNLEASED_LIMIT_MS);
      expect(session()).not.toBeNull();
    },
  );

  it("is confirmed once its turn starts, and the session let go", async () => {
    await mount();
    await snapshot({ delivery: delivery("pending", 1), messages: [] });

    await deliveryChanged(delivery("started", 2));

    expect(firstMessage()).toBe("confirmed");
    expect(sends()).toEqual([]);
    expect(handoffs()).toEqual([]);
    await expectReleased();
  });

  it("is withdrawn when the computer puts it back unsent", async () => {
    await mount();
    await snapshot({ delivery: delivery("pending", 1), messages: [] });

    await deliveryChanged(withdrawn());

    expect(firstMessage()).toBe("withdrawn");
    expect(sends()).toEqual([]);
    await expectReleased();
  });

  it.each([
    ["started", () => delivery("started", 2)],
    ["withdrawn", withdrawn],
  ])("leaves no handoff when first seen already %s", async (_phase, view) => {
    await mount();

    await snapshot({ delivery: view(), messages: [] });
    await flush(1_000);

    expect(handoffs()).toEqual([]);
    expect(sends()).toEqual([]);
  });

  it("is confirmed when it is in the transcript with nothing to watch", async () => {
    await mount();

    await snapshot({ delivery: null, messages: [userMessage()] });
    await flush(1_000);

    expect(firstMessage()).toBe("confirmed");
    expect(sends()).toEqual([]);
    // Settled before the driver could drop it: the chat's tile would re-send.
    expect(handoffs()).toEqual([]);
    await expectReleased();
  });
});

describe("another chat's handoff in the same task", () => {
  it("is left alone", async () => {
    useInitialChatHandoffStore.getState().register({
      hostId: HOST_ID,
      userId: ACCOUNT_ID,
      epicId: started.taskId,
      chatId: "another-chat",
      messageId: "another-message",
      clientActionId: "another-action",
      content: { type: "doc", content: [] },
      settings: request({}).settings,
      worktreeIntent: null,
      placement: null,
      opensNewTask: false,
      createdAt: 1,
    });
    const before = handoffs();
    await mount();

    await snapshot({ delivery: null, messages: [] });
    await flush(1_000);

    expect(handoffs()).toEqual(before);
    expect(sends()).toEqual([]);
  });
});

/** How often a held task is looked for again. */
const RECHECK_MS = 60_000;

/** To the next look on the interval, and its answer. */
async function nextLook(): Promise<void> {
  await flush(RECHECK_MS);
  await flush(1_000);
}

describe("a first message whose task is looked for first", () => {
  it("never leases the chat of a task that is gone", async () => {
    computer.task = "confirmed-absent";

    await mount();
    await nextLook();

    expect(stream.opened).toBe(0);
    expect(firstMessage()).toBe("taskGone");
    expect(handoffs()).toEqual([]);
    expect(computer.creates).toHaveLength(1);
  });

  it.each([
    {
      name: "the computer cannot tell",
      arrange: () => {
        computer.task = "unknown";
      },
    },
    {
      name: "the computer does not answer",
      arrange: () => {
        computer.contextsFail = true;
      },
    },
  ])("holds the chat when $name", async ({ arrange }) => {
    arrange();

    await mount();
    await flush(RECHECK_MS);

    expect(stream.opened).toBe(1);
    expect(firstMessage()).toBe("unconfirmed");
    expect(handoffs()).toHaveLength(1);
  });

  it("lets go when the task is deleted while its chat is held", async () => {
    await mount();
    await snapshot({ delivery: delivery("pending", 1), messages: [] });
    expect(session()).not.toBeNull();
    computer.task = "confirmed-absent";

    await nextLook();
    await nextLook();

    expect(firstMessage()).toBe("taskGone");
    expect(handoffs()).toEqual([]);
    await expectReleased();
  });

  it("leaves a task another account started alone", async () => {
    const record = readTaskStart(REQUEST_ID);
    if (record?.start.status !== "started") throw new Error("not started");
    writeTaskStart(REQUEST_ID, {
      ...record,
      start: { ...record.start, accountId: "someone-else" },
    });
    computer.task = "confirmed-absent";
    const before = handoffs();
    const earlier = computer.requests().length;

    await mount();
    await flush(RECHECK_MS);

    expect(computer.requests()).toHaveLength(earlier);
    expect(stream.opened).toBe(0);
    expect(firstMessage()).toBe("unconfirmed");
    expect(handoffs()).toEqual(before);
  });
});

describe("one look that says the task is absent", () => {
  it("gives nothing up until the next look says so too", async () => {
    computer.task = "confirmed-absent";

    await mount();

    expect(firstMessage()).toBe("unconfirmed");
    expect(handoffs()).toHaveLength(1);

    // Found again: an earlier "absent" no longer counts.
    computer.task = "exists";
    await nextLook();
    computer.task = "confirmed-absent";
    await nextLook();
    expect(firstMessage()).toBe("unconfirmed");

    await nextLook();
    expect(firstMessage()).toBe("taskGone");
  });
});

describe("a handoff that had failed before its chat was seen", () => {
  it("is not taken for a withdrawn message", async () => {
    const scope = {
      hostId: HOST_ID,
      userId: ACCOUNT_ID,
      epicId: started.taskId,
    };
    useInitialChatHandoffStore.getState().markFailed(scope, "Lost.");
    expect(handoffs()).toEqual([expect.objectContaining({ status: "failed" })]);

    await mount();
    expect(firstMessage()).toBe("unconfirmed");

    await snapshot({ delivery: delivery("started", 2), messages: [] });
    expect(firstMessage()).toBe("confirmed");
  });
});

describe("a task parked while its chat is held", () => {
  afterEach(() => {
    __resetEpicParkingForTests();
    __resetAgentActivityStoreForTests();
  });

  it("is held by a new session, which still hears what became of it", async () => {
    // Parking fails closed until the chat host's activity stream answers.
    __setHostAgentActivityHealthForTests(HOST_ID, {
      connectionStatus: "open",
      servedBy: "cloud",
      cloudSyncStatus: "connected",
      stateFrameSeenThisEpoch: true,
    });
    await mount();

    act(() => syncEpicParkingOpenTabs(new Set([started.taskId])));
    await flush(PARK_HIDDEN_EPIC_AFTER_MS);
    await flush(1_000);
    expect(isEpicParked(started.taskId)).toBe(true);
    expect(stream.opened).toBe(2);

    await snapshot({ delivery: delivery("started", 2), messages: [] });
    expect(firstMessage()).toBe("confirmed");
  });
});

describe("a chat the computer no longer has", () => {
  it("is let go for this run, its record left unconfirmed", async () => {
    await mount();

    act(() => {
      callbacks().onConnectionStatus(
        "closed",
        {
          kind: "fatalError",
          details: {
            code: "CHAT_NOT_VISIBLE",
            reason: "Chat is not visible to this user",
            incompatibleMethods: null,
            upgradeGuidance: null,
          },
          signInVerdict: null,
        },
        null,
        null,
      );
    });
    await flush(0);
    await expectReleased();
    await nextLook();

    expect(stream.opened).toBe(1);
    expect(firstMessage()).toBe("unconfirmed");
  });
});

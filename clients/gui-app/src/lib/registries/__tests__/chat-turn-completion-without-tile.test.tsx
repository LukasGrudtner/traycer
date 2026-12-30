/**
 * What the app can know about a turn that finishes in a chat held only by a
 * lease, with no chat tile mounted.
 *
 * The registry, the lease hook, `ChatStreamClient`, the session store, its
 * reducers, the flush coordinator and `subscribeChatTurnCompletions` are the
 * production ones. Only the socket, the host directory and the host client are
 * faked. Frames follow the order host 1.5.5 sends them in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import type { HostDirectoryEntry } from "@traycer-clients/shared/host-client/host-directory";
import type {
  IStreamSession,
  ServerFrameHandler,
  StatusChangeHandler,
  StreamFrameEnvelope,
} from "@traycer-clients/shared/host-transport/i-stream-session";
import type { IHostStreamClient } from "@traycer-clients/shared/host-transport/host-stream-client";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import type { HostStreamRpcRegistry } from "@traycer/protocol/host/registry";
import type { DurableStreamTransport } from "@/lib/host/durable-stream-transport";

const HOST_ID = "completion-host";
const EPIC_ID = "completion-epic";
const CHAT_ID = "completion-chat";
const USER_ID = "completion-user";
const TURN_ID = "turn-1";

const hostEntry = vi.hoisted((): { value: HostDirectoryEntry | null } => ({
  value: null,
}));
vi.mock("@/hooks/host/use-host-directory-entry", () => ({
  useHostDirectoryEntry: () => hostEntry.value,
}));

const globalClient = vi.hoisted(
  (): { value: HostClient<HostRpcRegistry> | null } => ({ value: null }),
);
const authService = vi.hoisted(() => ({
  revalidateCurrentContext: () => Promise.resolve({ kind: "valid" as const }),
}));
vi.mock("@/lib/host", () => ({
  useHostClient: () => {
    if (globalClient.value === null) {
      throw new Error("test: global client not configured");
    }
    return globalClient.value;
  },
  useAuthService: () => authService,
}));

const openTransport = vi.hoisted(
  (): { fn: ((hostId: string) => DurableStreamTransport) | null } => ({
    fn: null,
  }),
);
const stableOpenTransport = vi.hoisted(() => (hostId: string) => {
  if (openTransport.fn === null) {
    throw new Error("test: transport not configured");
  }
  return openTransport.fn(hostId);
});
vi.mock("@/lib/host/use-durable-stream-transport", () => ({
  useDurableStreamTransportFactory: () => stableOpenTransport,
}));

import { startTaskReplyOfTurn } from "@/lib/projects/start-task-reply";
import {
  observeStartTaskTurns,
  startTaskHold,
  type StartTaskTurns,
} from "@/lib/projects/start-task-turn-watch";
import {
  disposeAllChatSessions,
  getChatSessionRegistry,
  useChatSessionHandleForContainer,
} from "@/lib/registries/chat-session-registry";
import {
  subscribeChatTurnCompletions,
  type ChatTurnCompletion,
} from "@/lib/chats/chat-turn-completions";
import type {
  ChatSessionState,
  ChatSessionStoreHandle,
} from "@/stores/chats/chat-session-store";
import { FRAME_TIMEOUT_FALLBACK_MS } from "@/stores/chats/stream-flush-coordinator";
import { useAuthStore } from "@/stores/auth/auth-store";
import { __resetAgentActivityStoreForTests } from "@/stores/agent-activity-store";

// ─── The socket ─────────────────────────────────────────────────────────────

interface Wire {
  frame: ServerFrameHandler;
  status: StatusChangeHandler;
  readonly sent: StreamFrameEnvelope[];
}

const wires: Wire[] = [];

function wire(): Wire {
  const latest = wires.at(-1);
  if (latest === undefined) throw new Error("test: nothing subscribed");
  return latest;
}

function fakeStreamSession(): IStreamSession {
  const opened: Wire = {
    frame: () => undefined,
    status: () => undefined,
    sent: [],
  };
  wires.push(opened);
  return {
    sendClientFrame: (envelope) => {
      opened.sent.push(envelope);
    },
    onServerFrame: (handler) => {
      opened.frame = handler;
    },
    onStatusChange: (handler) => {
      opened.status = handler;
    },
    // The line a 1.5 host negotiates: windowed transcript.
    getNegotiatedSchemaVersion: () => ({ major: 1, minor: 41 }),
    requestReconnect: () => undefined,
    hasSentOpenRequest: () => true,
    close: () => undefined,
  };
}

function fakeWsStreamClient(): IHostStreamClient<HostStreamRpcRegistry> {
  return {
    subscribe: () => fakeStreamSession(),
    subscribeWithParamsProvider: () => fakeStreamSession(),
    close: () => undefined,
    isClosed: () => false,
    notifyBearerRotated: () => undefined,
    notifyCloudVerdictChanged: () => undefined,
    reconnectAll: () => undefined,
    isReady: () => true,
    getMethodSupport: () => "unknown",
    subscribeMethodSupport: () => () => undefined,
    getMethodSchemaVersion: () => null,
    subscribeAvailabilityRecovered: () => () => undefined,
    getClosedReason: () => null,
    onClosed: () => () => undefined,
    instanceId: "fake-stream-client",
  };
}

// ─── Records and frames ─────────────────────────────────────────────────────

const PERSON = { type: "user", userId: USER_ID };
const AGENT = {
  type: "agent",
  harnessId: "claude",
  agentId: "other-agent",
  displayName: "Task agent",
  reply: { expectsReply: false },
  inReplyTo: null,
};

const DOC = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "do it" }] }],
};

function userRow(messageId: string, sender: typeof PERSON | typeof AGENT) {
  return {
    role: "user",
    messageId,
    sender,
    message:
      sender.type === "user"
        ? { kind: "user", content: DOC, browserAnnotations: [] }
        : {
            kind: "agent",
            content: DOC,
            fromAgentId: "other-agent",
            senderTitle: "Task agent",
            senderHarnessId: "claude",
            reply: { expectsReply: false },
          },
    timestamp: 1,
    sessionAnchor: null,
  };
}

function replyRow(messageId: string, text: string) {
  return {
    role: "assistant",
    messageId,
    sender: {
      type: "agent",
      harnessId: "claude",
      agentId: "claude-sonnet-4",
      displayName: "Claude",
      reply: { expectsReply: false },
      inReplyTo: null,
    },
    blocks: [
      {
        type: "text",
        blockId: "text-1",
        status: "completed",
        timestamp: 4,
        text,
      },
    ],
    startedAt: 2,
    timestamp: 4,
    turnId: TURN_ID,
    usage: null,
    reasoningEffort: null,
    serviceTier: null,
    envCredentialVar: null,
    imageResolutions: [],
  };
}

function requestIdOf(frame: StreamFrameEnvelope | undefined): string {
  const request: unknown = frame?.request;
  if (
    typeof request !== "object" ||
    request === null ||
    !("requestId" in request) ||
    typeof request.requestId !== "string"
  ) {
    throw new Error("test: no range request");
  }
  return request.requestId;
}

function send(kind: string, body: Record<string, unknown>): void {
  act(() => {
    wire().frame(
      {
        kind,
        hasBinaryPayload: false,
        epicId: EPIC_ID,
        chatId: CHAT_ID,
        ...body,
      },
      null,
    );
  });
}

/** Answers the range the store asked for by itself; nothing draws the chat. */
function answerRange(messages: ReadonlyArray<object>): void {
  const asked = wire().sent.find((frame) => frame.kind === "loadRange");
  expect(asked).toMatchObject({ request: { fromOrdinal: 0, toOrdinal: 1 } });
  send("range", {
    range: {
      requestId: requestIdOf(asked),
      epoch: 1,
      fromOrdinal: 0,
      rowIds: ["m-1", `assistant:${TURN_ID}`],
      messages,
      events: [],
      rowContext: {},
      reachedStart: true,
      reachedEnd: true,
    },
  });
}

function skeletonEntry(rowId: string, role: "user" | "assistant") {
  return { rowId, createdAt: 1, role, byteLength: 10, bodyDigest: "d" };
}

function flushDeltas(): void {
  act(() => {
    vi.advanceTimersByTime(FRAME_TIMEOUT_FALLBACK_MS);
  });
}

/** The index change the host sends once the running turn has its rows. */
function appendTurnRows(): void {
  send("indexChanged", {
    epoch: 1,
    rowCount: 2,
    indexRevision: 1,
    changes: [
      {
        type: "appended",
        entries: [
          skeletonEntry("m-1", "user"),
          skeletonEntry(`assistant:${TURN_ID}`, "assistant"),
        ],
      },
    ],
  });
}

function sendStatus(status: "open" | "reconnecting"): void {
  act(() => {
    wire().status(status, null, null, null);
  });
}

function sendSnapshot(input: {
  readonly rowCount: number;
  readonly tail: {
    readonly fromOrdinal: number;
    readonly rowIds: ReadonlyArray<string>;
    readonly messages: ReadonlyArray<object>;
    readonly events: ReadonlyArray<object>;
  };
}): void {
  send("snapshot", {
    snapshot: {
      chat: {
        id: CHAT_ID,
        parentId: null,
        userId: USER_ID,
        hostId: HOST_ID,
        title: "Main chat",
        createdAt: 1,
        updatedAt: 1,
        isTitleEditedByUser: false,
        sessionRef: null,
        settings: null,
        archivedAt: null,
        lastDeliveredRolesDigest: null,
      },
      access: { role: "owner", ownerUserId: USER_ID, canAct: true },
      queue: { status: "idle", items: [] },
      runStatus: "idle",
      activeTurn: null,
      pendingApprovals: [],
      pendingInterviews: [],
      worktreeBinding: null,
      missingWorktreePaths: [],
      pendingFileEditApprovals: [],
      accumulatedFileChangeCount: 0,
      managedCommands: [],
      heldUpdates: [],
      transcriptEpoch: 1,
      rowCount: input.rowCount,
      indexRevision: null,
      tail: input.tail,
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
}

const EMPTY_TAIL = { fromOrdinal: 0, rowIds: [], messages: [], events: [] };

function finishedTail(userMessageId: string, text: string) {
  return {
    fromOrdinal: 0,
    rowIds: [userMessageId, `assistant:${TURN_ID}`],
    messages: [userRow(userMessageId, PERSON), replyRow("durable-reply", text)],
    events: [turnEvent("turn.completed", userMessageId)],
  };
}

function turnState(input: {
  readonly runStatus: "running" | "stopping" | "idle";
  readonly status:
    | "running"
    | "stopping"
    | "completed"
    | "stopped"
    | "interrupted"
    | null;
  readonly userMessageId: string;
}): void {
  send("turnStateChanged", {
    runStatus: input.runStatus,
    turnInProgress: input.status !== null,
    activeTurn:
      input.status === null
        ? null
        : {
            turnId: TURN_ID,
            status: input.status,
            harnessId: "claude",
            model: "claude-sonnet-4",
            profileId: null,
            userMessageId: input.userMessageId,
            startedAt: 2,
            updatedAt: 2,
          },
  });
}

function delta(event: Record<string, unknown>): void {
  send("blockDelta", { event: { timestamp: 3, ...event } });
}

function textDelta(text: string): void {
  delta({ type: "text.delta", blockId: "text-1", delta: text });
}

function turnEvent(
  type: "turn.completed" | "turn.stopped" | "turn.interrupted",
  userMessageId: string,
) {
  return {
    eventId: `${type}:${TURN_ID}`,
    type,
    timestamp: 5,
    clientActionId: null,
    actor: null,
    message: null,
    turnId: TURN_ID,
    messageId: userMessageId,
    queueItemId: null,
    approvalId: null,
    blockId: null,
    severity: "info",
    metadata: null,
  };
}

/** A turn started by `sender`, or by the host itself when `sender` is `null`. */
function startTurn(sender: typeof PERSON | typeof AGENT | null): void {
  sendStatus("open");
  sendSnapshot({ rowCount: 0, tail: EMPTY_TAIL });
  // A host-fired turn (shell notice, scheduled wake) mints an id and writes no
  // user row for it.
  if (sender !== null) {
    send("messageAccepted", { message: userRow("m-1", sender) });
  }
  turnState({ runStatus: "running", status: "running", userMessageId: "m-1" });
}

const TERMINAL_STATUS = {
  "turn.completed": "completed",
  "turn.stopped": "stopped",
  "turn.interrupted": "interrupted",
} as const;

/** The host's turn end: terminal status, terminal event, then idle. */
function endTurn(
  type: "turn.completed" | "turn.stopped" | "turn.interrupted",
): void {
  const status = TERMINAL_STATUS[type];
  turnState({ runStatus: "running", status, userMessageId: "m-1" });
  send("eventAppended", { event: turnEvent(type, "m-1") });
  turnState({ runStatus: "idle", status: null, userMessageId: "m-1" });
}

// ─── The holder and what it reads ───────────────────────────────────────────

function wrapper(props: { readonly children: ReactNode }): ReactNode {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  );
}

/** The lease alone: a hook, no component that draws the chat. */
function holdChat() {
  return renderHook(
    () => useChatSessionHandleForContainer(EPIC_ID, CHAT_ID, HOST_ID, true),
    { wrapper },
  );
}

function held(): ChatSessionStoreHandle {
  const handle = getChatSessionRegistry().peek(EPIC_ID, CHAT_ID, HOST_ID);
  if (handle === null) throw new Error("test: no session held");
  return handle;
}

function state(): ChatSessionState {
  return held().store.getState();
}

interface Reported {
  readonly completion: ChatTurnCompletion;
  readonly at: ChatSessionState;
}

/** The store as it stood at the instant each completion was reported. */
function watchCompletions(): Reported[] {
  const reported: Reported[] = [];
  unsubscribers.push(
    subscribeChatTurnCompletions((completion) => {
      reported.push({ completion, at: state() });
    }),
  );
  return reported;
}

function replyIn(at: ChatSessionState) {
  const reply = at.messages.find(
    (message) => message.role === "assistant" && message.turnId === TURN_ID,
  );
  if (reply === undefined || reply.role !== "assistant") {
    throw new Error("test: no reply in the store");
  }
  return reply;
}

function textOf(at: ChatSessionState): string {
  return replyIn(at)
    .blocks.flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

function senderTypeOf(at: ChatSessionState, messageId: string): string | null {
  const row = at.messages.find((message) => message.messageId === messageId);
  return row === undefined || row.role !== "user" ? null : row.sender.type;
}

const unsubscribers: Array<() => void> = [];
const droppedFrames: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  wires.length = 0;
  droppedFrames.length = 0;
  vi.spyOn(console, "warn").mockImplementation((message: string) => {
    if (message.includes("dropping frame")) droppedFrames.push(message);
  });
  hostEntry.value = {
    hostId: HOST_ID,
    label: "This Mac",
    kind: "local",
    websocketUrl: "ws://127.0.0.1:1/stream",
    version: "2.0.0",
    transportDialability: "dialable",
  };
  openTransport.fn = () => ({
    wsStreamClient: fakeWsStreamClient(),
    close: () => undefined,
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
    createRequestContextFixture({ origin: "renderer", bearerToken: "tok-1" }),
  );
  globalClient.value = client;
  useAuthStore.setState({
    status: "signed-in",
    profile: {
      userId: USER_ID,
      userName: USER_ID,
      email: "completion-user@example.com",
    },
  });
});

afterEach(() => {
  for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
  cleanup();
  disposeAllChatSessions();
  __resetAgentActivityStoreForTests();
  useAuthStore.setState({ profile: null, status: "signed-out" });
  hostEntry.value = null;
  globalClient.value = null;
  openTransport.fn = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  // A frame that fails the wire schema is otherwise dropped in silence.
  expect(droppedFrames).toEqual([]);
});

describe("a turn finishing in a chat with no tile", () => {
  it("is reported with the whole reply text, including deltas not yet flushed", () => {
    holdChat();
    const reported = watchCompletions();
    startTurn(PERSON);
    textDelta("Here is the plan. ");
    textDelta("<TRAYCER_START_TASK>\ntitle: x\n");
    textDelta("brief\n</TRAYCER_START_TASK>");

    // No timer has advanced: the deltas are still in the flush buffer.
    expect(state().liveAssistantMessage?.blocks ?? []).toEqual([]);
    endTurn("turn.completed");

    expect(reported).toHaveLength(1);
    expect(textOf(reported[0].at)).toBe(
      "Here is the plan. <TRAYCER_START_TASK>\ntitle: x\nbrief\n</TRAYCER_START_TASK>",
    );
  });

  it("holds only a stand-in reply id then, and the durable one after a later frame", () => {
    holdChat();
    const reported = watchCompletions();
    startTurn(PERSON);
    textDelta("done");
    endTurn("turn.completed");

    expect(replyIn(reported[0].at).messageId).toBe(
      `transient-live-assistant:${TURN_ID}`,
    );

    sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });
    expect(replyIn(state()).messageId).toBe("durable-reply");
    expect(reported).toHaveLength(1);
  });

  it("holds the durable id already when the row was fetched during the turn", () => {
    holdChat();
    const reported = watchCompletions();
    startTurn(PERSON);
    textDelta("do");
    flushDeltas();
    appendTurnRows();
    answerRange([userRow("m-1", PERSON), replyRow("durable-reply", "do")]);
    textDelta("ne");
    endTurn("turn.completed");

    expect(replyIn(reported[0].at).messageId).toBe("durable-reply");
    expect(textOf(reported[0].at)).toBe("done");
  });

  // Why nothing reads the reply before the next snapshot: when a range seats the
  // row while a delta is still buffered, the text is wrong until that snapshot.
  it("has the right text after the next snapshot when the range answered first", () => {
    holdChat();
    startTurn(PERSON);
    textDelta("do");
    appendTurnRows();
    answerRange([userRow("m-1", PERSON), replyRow("durable-reply", "do")]);
    textDelta("ne");
    endTurn("turn.completed");

    sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });
    expect(textOf(state())).toBe("done");
  });

  it("fetches a reply that did not fit the snapshot without any viewport", () => {
    holdChat();
    startTurn(PERSON);
    textDelta("done");
    endTurn("turn.completed");

    sendSnapshot({
      rowCount: 2,
      tail: { fromOrdinal: 2, rowIds: [], messages: [], events: [] },
    });

    answerRange([userRow("m-1", PERSON), replyRow("durable-reply", "done")]);
    expect(replyIn(state()).messageId).toBe("durable-reply");
  });

  it("is not reported while the chat stays busy: a queued turn or background work", () => {
    holdChat();
    const reported = watchCompletions();
    startTurn(PERSON);
    textDelta("done");
    turnState({
      runStatus: "running",
      status: "completed",
      userMessageId: "m-1",
    });
    send("eventAppended", { event: turnEvent("turn.completed", "m-1") });
    turnState({ runStatus: "running", status: null, userMessageId: "m-1" });

    expect(reported).toEqual([]);
    // The turn's own end is in the store all the same.
    expect(state().activeTurn).toBeNull();
    expect(state().events.map((event) => [event.type, event.turnId])).toEqual([
      ["turn.completed", TURN_ID],
    ]);
    expect(textOf(state())).toBe("done");
  });
});

describe("who started the turn", () => {
  it.each([
    { starter: "the person", sender: PERSON, senderType: "user" },
    { starter: "an agent", sender: AGENT, senderType: "agent" },
    { starter: "the host", sender: null, senderType: null },
  ])("tells a turn $starter started", ({ sender, senderType }) => {
    holdChat();
    startTurn(sender);
    const userMessageId = state().activeTurn?.userMessageId ?? null;
    textDelta("done");
    endTurn("turn.completed");

    expect(userMessageId).toBe("m-1");
    expect(senderTypeOf(state(), "m-1")).toBe(senderType);
    expect(state().events.at(-1)?.messageId).toBe("m-1");
  });

  it("sees a person's message steered into an agent's turn", () => {
    holdChat();
    const reported = watchCompletions();
    startTurn(AGENT);
    textDelta("working");
    send("messageAccepted", { message: userRow("m-steer", PERSON) });
    delta({
      type: "steer.submitted",
      blockId: "steer-1",
      queueItemId: "q-1",
      messageId: "m-steer",
      content: { type: "doc", content: [] },
      sender: PERSON,
    });
    endTurn("turn.completed");

    const steers = replyIn(reported[0].at).blocks.flatMap((block) =>
      block.type === "steer"
        ? [{ messageId: block.messageId, sender: block.sender?.type }]
        : [],
    );
    expect(steers).toEqual([{ messageId: "m-steer", sender: "user" }]);
    expect(senderTypeOf(reported[0].at, "m-1")).toBe("agent");
  });
});

describe("how the turn ended", () => {
  it("leaves the terminal event of a failed turn, which the completion report does not show", () => {
    holdChat();
    const reported = watchCompletions();
    startTurn(PERSON);
    textDelta("partial");
    endTurn("turn.interrupted");

    expect(reported).toHaveLength(1);
    expect(reported[0].at.events.at(-1)).toMatchObject({
      type: "turn.interrupted",
      turnId: TURN_ID,
    });
  });

  it("is not reported for a stopped turn, and keeps its terminal event", () => {
    holdChat();
    const reported = watchCompletions();
    startTurn(PERSON);
    textDelta("partial");
    turnState({
      runStatus: "stopping",
      status: "stopping",
      userMessageId: "m-1",
    });
    send("eventAppended", { event: turnEvent("turn.stopped", "m-1") });
    turnState({ runStatus: "idle", status: null, userMessageId: "m-1" });

    expect(reported).toEqual([]);
    expect(state().events.at(-1)).toMatchObject({
      type: "turn.stopped",
      turnId: TURN_ID,
    });
  });
});

describe("seen live, or learned afterwards", () => {
  it("changes no snapshot revision when the turn ends on live frames", () => {
    holdChat();
    startTurn(PERSON);
    const before = state().lastSendSnapshotRevision;
    textDelta("done");
    endTurn("turn.completed");

    expect(state().lastSendSnapshotRevision).toBe(before);
    expect(state().connectionStatus).toBe("open");
  });

  it("reports a turn that finished while disconnected, marked by the drop and a snapshot", () => {
    holdChat();
    const reported = watchCompletions();
    const statuses: string[] = [];
    startTurn(PERSON);
    const before = state().lastSendSnapshotRevision;
    unsubscribers.push(
      held().store.subscribe((next) => {
        statuses.push(next.connectionStatus);
      }),
    );

    sendStatus("reconnecting");
    sendStatus("open");
    sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });

    expect(reported).toHaveLength(1);
    expect(statuses).toContain("reconnecting");
    expect(reported[0].at.lastSendSnapshotRevision).not.toBe(before);
    expect(reported[0].at.events.at(-1)?.type).toBe("turn.completed");
  });

  it("reports nothing for a session opened on an already finished reply", () => {
    holdChat();
    const reported = watchCompletions();
    sendStatus("open");
    sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });

    expect(textOf(state())).toBe("done");
    expect(reported).toEqual([]);
  });
});

describe("the start-task watch over the real store", () => {
  function watchTurns(): () => StartTaskTurns {
    let turns: StartTaskTurns = new Map();
    unsubscribers.push(
      held().store.subscribe((at) => {
        turns = observeStartTaskTurns(turns, at);
      }),
    );
    return () => turns;
  }

  function holdFor(signedInUserId: string, switchOn: boolean) {
    const reply = startTaskReplyOfTurn(state().messages, TURN_ID);
    if (reply === null) throw new Error("test: no reply in the store");
    return startTaskHold({
      switchOn,
      signedInUserId,
      userMessageId: "m-1",
      reply,
      messages: state().messages,
    });
  }

  it("settles a completed turn only at the next snapshot", () => {
    holdChat();
    const turns = watchTurns();
    startTurn(PERSON);
    textDelta("done");
    endTurn("turn.completed");
    expect(turns().get(TURN_ID)?.end).toBe("completed");

    sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });

    expect(turns().get(TURN_ID)).toMatchObject({
      end: "settled",
      userMessageId: "m-1",
    });
  });

  it("does not count a turn first seen stopping as seen running", () => {
    holdChat();
    const turns = watchTurns();
    sendStatus("open");
    sendSnapshot({ rowCount: 0, tail: EMPTY_TAIL });

    turnState({
      runStatus: "stopping",
      status: "stopping",
      userMessageId: "m-1",
    });

    expect(state().activeTurn?.turnId).toBe(TURN_ID);
    expect(turns().has(TURN_ID)).toBe(false);
  });

  it("never settles a turn whose connection dropped before that snapshot", () => {
    holdChat();
    const turns = watchTurns();
    startTurn(PERSON);
    textDelta("done");
    endTurn("turn.completed");
    sendStatus("reconnecting");
    sendStatus("open");
    sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });

    expect(turns().get(TURN_ID)?.end).toBe("dropped");
  });

  it.each(["turn.stopped", "turn.interrupted"] as const)(
    "never settles a turn ended by %s",
    (type) => {
      holdChat();
      const turns = watchTurns();
      startTurn(PERSON);
      textDelta("done");
      endTurn(type);
      sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });

      expect(turns().get(TURN_ID)?.end).toBe("cut");
    },
  );

  it("lets only the signed-in person's own message start by itself", () => {
    holdChat();
    startTurn(PERSON);
    textDelta("done");
    endTurn("turn.completed");
    sendSnapshot({ rowCount: 2, tail: finishedTail("m-1", "done") });

    expect(holdFor(USER_ID, true)).toBeNull();
    expect(holdFor("someone-else", true)).toBe("not_from_person");
    expect(holdFor(USER_ID, false)).toBe("switched_off");
  });

  it.each([
    { from: "an agent", sender: AGENT, hold: "from_agent" },
    {
      from: "the host, with no user row",
      sender: null,
      hold: "not_from_person",
    },
  ])("holds a turn started by $from", ({ sender, hold }) => {
    holdChat();
    startTurn(sender);
    textDelta("done");
    endTurn("turn.completed");

    expect(holdFor(USER_ID, true)).toBe(hold);
  });
});

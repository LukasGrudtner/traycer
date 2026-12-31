/**
 * The host's side of chat streams, for tests that hold several chats at once.
 * Records and frame order are those of `chat-turn-completion-without-tile`.
 */
import { COURIER_PERSON_RECIPIENT } from "@traycer/protocol/host/courier/constants";
import { act } from "@testing-library/react";
import type {
  IStreamSession,
  ServerFrameHandler,
  StatusChangeHandler,
} from "@traycer-clients/shared/host-transport/i-stream-session";
import type { IHostStreamClient } from "@traycer-clients/shared/host-transport/host-stream-client";
import type { HostStreamRpcRegistry } from "@traycer/protocol/host/registry";
import {
  ACCOUNT_ID,
  HOST_ID,
  MAIN_CHAT_SETTINGS,
} from "@/lib/projects/__tests__/start-task-fixtures";

export { HOST_ID };
export const USER_ID = ACCOUNT_ID;

interface Wire {
  frame: ServerFrameHandler;
  status: StatusChangeHandler;
  closed: boolean;
  /** Read when looked up: the params name the chat. */
  readonly chatId: () => unknown;
}

const wires: Wire[] = [];
export const droppedFrames: string[] = [];

export function resetWires(): void {
  wires.length = 0;
  droppedFrames.length = 0;
}

/** The newest stream opened for this chat. */
export function wireOf(chatId: string): Wire {
  const found = wires.findLast((candidate) => candidate.chatId() === chatId);
  if (found === undefined) throw new Error(`test: no stream for ${chatId}`);
  return found;
}

function fakeStreamSession(chatId: () => unknown): IStreamSession {
  const opened: Wire = {
    frame: () => undefined,
    status: () => undefined,
    closed: false,
    chatId,
  };
  wires.push(opened);
  return {
    sendClientFrame: () => undefined,
    onServerFrame: (handler) => {
      opened.frame = handler;
    },
    onStatusChange: (handler) => {
      opened.status = handler;
    },
    getNegotiatedSchemaVersion: () => ({ major: 1, minor: 41 }),
    requestReconnect: () => undefined,
    hasSentOpenRequest: () => true,
    close: () => {
      opened.closed = true;
    },
  };
}

export function fakeWsStreamClient(): IHostStreamClient<HostStreamRpcRegistry> {
  return {
    subscribe: () => fakeStreamSession(() => null),
    subscribeWithParamsProvider: (_method, paramsProvider) =>
      fakeStreamSession(() => {
        const params: unknown = paramsProvider({ major: 1, minor: 41 });
        return typeof params === "object" &&
          params !== null &&
          "chatId" in params
          ? params.chatId
          : null;
      }),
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

export type Sender =
  | { readonly type: "user"; readonly userId: string }
  | {
      readonly type: "agent";
      readonly harnessId: string;
      readonly agentId: string;
      readonly displayName: string;
      readonly reply: { readonly expectsReply: boolean };
      readonly inReplyTo: null;
    };

export const PERSON: Sender = { type: "user", userId: USER_ID };
export const OTHER_PERSON: Sender = { type: "user", userId: "someone-else" };
export const AGENT: Sender = {
  type: "agent",
  harnessId: "claude",
  agentId: "other-agent",
  displayName: "Task agent",
  reply: { expectsReply: false },
  inReplyTo: null,
};

function doc(text: string) {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

export function userRow(messageId: string, sender: Sender, text: string) {
  return {
    role: "user",
    messageId,
    sender,
    message:
      sender.type === "user"
        ? { kind: "user", content: doc(text), browserAnnotations: [] }
        : {
            kind: "agent",
            content: doc(text),
            fromAgentId: sender.agentId,
            senderTitle: sender.displayName,
            senderHarnessId: "claude",
            reply: { expectsReply: false },
          },
    timestamp: 1,
    sessionAnchor: null,
  };
}

export interface ReplyText {
  readonly blockId: string;
  readonly text: string;
  readonly parentBlockId?: string;
}

/** A message put into the running turn, as the reply records it. */
export interface Steer {
  readonly messageId: string;
  readonly sender: Sender;
}

function textBlock(block: ReplyText) {
  return {
    type: "text",
    status: "completed",
    timestamp: 4,
    ...block,
  };
}

function steerBlock(steer: Steer) {
  return {
    type: "steer",
    blockId: `steer:${steer.messageId}`,
    status: "completed",
    timestamp: 4,
    queueItemId: "q-1",
    messageId: steer.messageId,
    content: doc("do it"),
    sender: steer.sender,
  };
}

export interface Turn {
  readonly chatId: string;
  readonly taskId: string;
  readonly turnId: string;
  /** `null` for a turn the host started itself: no user row. */
  readonly starter: Sender | null;
  /** What the starting message says. */
  readonly asks: string;
}

function send(
  turn: Turn,
  kind: string,
  body: Readonly<Record<string, unknown>>,
): void {
  act(() => {
    wireOf(turn.chatId).frame(
      {
        kind,
        hasBinaryPayload: false,
        epicId: turn.taskId,
        chatId: turn.chatId,
        ...body,
      },
      null,
    );
  });
}

export function sendStatus(chatId: string, status: "open" | "reconnecting") {
  act(() => {
    wireOf(chatId).status(status, null, null, null);
  });
}

export type TerminalType =
  | "turn.completed"
  | "turn.stopped"
  | "turn.interrupted";

const STATUS_OF = {
  "turn.completed": "completed",
  "turn.stopped": "stopped",
  "turn.interrupted": "interrupted",
} as const;

export interface TurnEnding {
  readonly type: TerminalType;
  readonly metadata: Readonly<Record<string, unknown>> | null;
}

export const COMPLETED: TurnEnding = {
  type: "turn.completed",
  metadata: null,
};

function userMessageIdOf(turn: Turn): string {
  return `m:${turn.turnId}`;
}

function turnEvent(turn: Turn, ending: TurnEnding) {
  return {
    eventId: `${ending.type}:${turn.turnId}`,
    type: ending.type,
    timestamp: 5,
    clientActionId: null,
    actor: null,
    message: null,
    turnId: turn.turnId,
    messageId: userMessageIdOf(turn),
    queueItemId: null,
    approvalId: null,
    blockId: null,
    severity: "info",
    metadata: ending.metadata,
  };
}

interface SnapshotTail {
  readonly fromOrdinal: number;
  readonly rowIds: ReadonlyArray<string>;
  readonly messages: ReadonlyArray<object>;
  readonly events: ReadonlyArray<object>;
}

function sendSnapshotFrame(turn: Turn, tail: SnapshotTail): void {
  send(turn, "snapshot", {
    snapshot: {
      chat: {
        id: turn.chatId,
        parentId: null,
        userId: USER_ID,
        hostId: HOST_ID,
        title: "Main chat",
        createdAt: 1,
        updatedAt: 1,
        isTitleEditedByUser: false,
        sessionRef: null,
        settings: MAIN_CHAT_SETTINGS,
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
      rowCount: tail.rowIds.length,
      indexRevision: null,
      tail,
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

/** A chat with no messages yet, on an open stream. */
export function openEmptyChat(turn: Turn): void {
  sendStatus(turn.chatId, "open");
  sendSnapshotFrame(turn, {
    fromOrdinal: 0,
    rowIds: [],
    messages: [],
    events: [],
  });
}

function turnState(
  turn: Turn,
  runStatus: "running" | "idle",
  status: "running" | "completed" | "stopped" | "interrupted" | null,
): void {
  send(turn, "turnStateChanged", {
    runStatus,
    turnInProgress: status !== null,
    activeTurn:
      status === null
        ? null
        : {
            turnId: turn.turnId,
            status,
            harnessId: "claude",
            model: "claude-sonnet-4",
            profileId: null,
            userMessageId: userMessageIdOf(turn),
            startedAt: 2,
            updatedAt: 2,
          },
  });
}

export function startTurn(turn: Turn): void {
  if (turn.starter !== null) {
    send(turn, "messageAccepted", {
      message: userRow(userMessageIdOf(turn), turn.starter, turn.asks),
    });
  }
  turnState(turn, "running", "running");
}

export function textDelta(turn: Turn, block: ReplyText): void {
  send(turn, "blockDelta", {
    event: {
      timestamp: 3,
      type: "text.delta",
      blockId: block.blockId,
      delta: block.text,
      ...(block.parentBlockId === undefined
        ? {}
        : { parentBlockId: block.parentBlockId }),
    },
  });
}

export function steerDelta(turn: Turn, steer: Steer): void {
  send(turn, "messageAccepted", {
    message: userRow(steer.messageId, steer.sender, "do it"),
  });
  send(turn, "blockDelta", {
    event: {
      timestamp: 3,
      type: "steer.submitted",
      blockId: `steer:${steer.messageId}`,
      queueItemId: "q-1",
      messageId: steer.messageId,
      content: doc("do it"),
      sender: steer.sender,
    },
  });
}

export function endTurn(turn: Turn, ending: TurnEnding): void {
  turnState(turn, "running", STATUS_OF[ending.type]);
  send(turn, "eventAppended", { event: turnEvent(turn, ending) });
  turnState(turn, "idle", null);
}

/** A bot's message to the person, as the reply records it. */
export interface SentMessage {
  readonly blockId: string;
  readonly message: string;
}

function sentBlock(sent: SentMessage) {
  return {
    type: "tool_call",
    blockId: sent.blockId,
    status: "completed",
    timestamp: 4,
    toolName: "traycer_reply",
    inputSummary: null,
    inputDetail: null,
    error: null,
    agentMessageSend: {
      receiverAgentId: COURIER_PERSON_RECIPIENT,
      message: sent.message,
      responseId: null,
      expectReply: false,
    },
    agentMessageReceipt: null,
  };
}

export interface FinishedReply {
  readonly blocks: ReadonlyArray<ReplyText>;
  /** The messages the reply sent the person, after its text. */
  readonly sends?: ReadonlyArray<SentMessage>;
  readonly steers: ReadonlyArray<Steer>;
  readonly ending: TurnEnding;
}

/** The snapshot that carries the finished turn under its durable ids. */
export function sendFinishedSnapshot(turn: Turn, reply: FinishedReply): void {
  const users = [
    ...(turn.starter === null
      ? []
      : [userRow(userMessageIdOf(turn), turn.starter, turn.asks)]),
    ...reply.steers.map((steer) =>
      userRow(steer.messageId, steer.sender, "do it"),
    ),
  ];
  const assistant = {
    role: "assistant",
    messageId: `reply:${turn.turnId}`,
    sender: {
      type: "agent",
      harnessId: "claude",
      agentId: "claude-sonnet-4",
      displayName: "Claude",
      reply: { expectsReply: false },
      inReplyTo: null,
    },
    blocks: [
      ...reply.blocks.map(textBlock),
      ...(reply.sends ?? []).map(sentBlock),
      ...reply.steers.map(steerBlock),
    ],
    startedAt: 2,
    timestamp: 4,
    turnId: turn.turnId,
    usage: null,
    reasoningEffort: null,
    serviceTier: null,
    envCredentialVar: null,
    imageResolutions: [],
  };
  sendSnapshotFrame(turn, {
    fromOrdinal: 0,
    rowIds: [...users.map((row) => row.messageId), `assistant:${turn.turnId}`],
    messages: [...users, assistant],
    events: [turnEvent(turn, reply.ending)],
  });
}

/** Everything up to, not including, the snapshot after the turn. */
export function runTurn(turn: Turn, reply: FinishedReply): void {
  openEmptyChat(turn);
  startTurn(turn);
  for (const block of reply.blocks) textDelta(turn, block);
  for (const steer of reply.steers) steerDelta(turn, steer);
  endTurn(turn, reply.ending);
}

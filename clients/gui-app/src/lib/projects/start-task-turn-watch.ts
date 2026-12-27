import { isTransientLiveAssistantMessageId } from "@/lib/chat/transient-live-assistant-message-id";
import {
  startTaskReplyOfTurn,
  type ChatMessage,
  type StartTaskReply,
} from "@/lib/projects/start-task-reply";
import type { ChatSessionState } from "@/stores/chats/chat-session-store";

export type StartTaskChat = Pick<
  ChatSessionState,
  | "connectionStatus"
  | "activeTurn"
  | "events"
  | "lastSendSnapshotRevision"
  | "messages"
>;

/** A turn this window saw running in a main chat. */
export interface StartTaskTurn {
  /**
   * `completed` waits for the next snapshot and `settled` has had it. `cut`
   * (stopped, interrupted or truncated) and `dropped` (the connection was lost
   * before the reply was final) never start anything by themselves.
   */
  readonly end: "running" | "completed" | "settled" | "cut" | "dropped";
  /** The message that started it, once it has completed. */
  readonly userMessageId: string | null;
  /** How many snapshots the chat had had when it ended. */
  readonly endRevision: number;
}

export type StartTaskTurns = ReadonlyMap<string, StartTaskTurn>;

/** Why a completed turn's block waits for the person. */
export type StartTaskHold =
  | "switched_off"
  | "from_agent"
  | "agent_joined"
  | "not_from_person"
  | "hour_limit";

/** What became of a request this window would not or could not start. */
export type StartTaskOutcome =
  | { readonly kind: "hold"; readonly reason: StartTaskHold }
  /** A failure that left no record to read it from. */
  | { readonly kind: "failed"; readonly reason: string };

/** A request of one turn's reply, inside this window. */
export function startTaskOutcomeKey(turnId: string, blockIndex: number): string {
  return `${turnId}:${blockIndex}`;
}

/**
 * Moves the watched turns on by one state of the chat. A turn counts only when
 * it is seen running and the connection stays open until the snapshot after its
 * own `turn.completed`: before that snapshot the reply can still carry a
 * temporary id and repeat some of its text. Returns `turns` when nothing moved.
 */
export function observeStartTaskTurns(
  turns: StartTaskTurns,
  chat: StartTaskChat,
): StartTaskTurns {
  const open = chat.connectionStatus === "open";
  const revision = chat.lastSendSnapshotRevision ?? 0;
  const { activeTurn } = chat;
  const moved = new Map<string, StartTaskTurn>();
  if (activeTurn?.status === "running" && !turns.has(activeTurn.turnId)) {
    moved.set(activeTurn.turnId, {
      end: open ? "running" : "dropped",
      userMessageId: null,
      endRevision: revision,
    });
  }
  for (const [turnId, turn] of turns) {
    if (turn.end !== "running" && turn.end !== "completed") continue;
    if (!open) {
      moved.set(turnId, { ...turn, end: "dropped", endRevision: revision });
    } else if (turn.end === "running") {
      const ended = turnEnd(chat.events, turnId);
      if (ended !== null) {
        moved.set(turnId, { ...ended, endRevision: revision });
      }
    } else {
      const reply = startTaskReplyOfTurn(chat.messages, turnId);
      if (reply !== null && isStartTaskReplyFinal(reply, turn, chat)) {
        moved.set(turnId, { ...turn, end: "settled" });
      }
    }
  }
  return moved.size === 0 ? turns : new Map([...turns, ...moved]);
}

/**
 * The turns once their session is gone: what was not final can no longer be
 * followed, and the next session counts its snapshots from the start.
 */
export function releaseStartTaskTurns(turns: StartTaskTurns): StartTaskTurns {
  return new Map(
    [...turns].map(([turnId, turn]) => [
      turnId,
      {
        ...turn,
        end:
          turn.end === "running" || turn.end === "completed"
            ? "dropped"
            : turn.end,
        endRevision: 0,
      },
    ]),
  );
}

function turnEnd(
  events: StartTaskChat["events"],
  turnId: string,
): Pick<StartTaskTurn, "end" | "userMessageId"> | null {
  const cut = { end: "cut", userMessageId: null } as const;
  let completed: StartTaskChat["events"][number] | null = null;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.turnId !== turnId) continue;
    if (event.type === "turn.started") break;
    if (event.type === "turn.stopped" || event.type === "turn.interrupted") {
      return cut;
    }
    if (event.type === "turn.completed") completed = event;
  }
  if (completed === null) return null;
  // A reason marks a reply the provider cut short.
  if ((completed.metadata?.reason ?? null) !== null) return cut;
  return { end: "completed", userMessageId: completed.messageId };
}

/**
 * Whether the reply's id and text are the ones it keeps. `turn` is `null` for
 * one this window never saw running.
 */
export function isStartTaskReplyFinal(
  reply: StartTaskReply,
  turn: StartTaskTurn | null,
  chat: StartTaskChat,
): boolean {
  if (chat.activeTurn?.turnId === reply.turnKey) return false;
  const transient = reply.records.some((record) =>
    isTransientLiveAssistantMessageId(record.messageId),
  );
  if (transient) return false;
  if (turn === null || turn.end === "settled") return true;
  return (
    turn.end !== "running" &&
    (chat.lastSendSnapshotRevision ?? 0) > turn.endRevision
  );
}

/**
 * Why a completed reply's blocks may not start by themselves, or `null`. The
 * turn has to be the signed-in person's own: started by their message, with
 * nobody else's steered into it. `from_agent` is a turn an agent's message
 * started, `agent_joined` one it joined.
 */
export function startTaskHold(input: {
  readonly switchOn: boolean;
  readonly signedInUserId: string | null;
  readonly userMessageId: string | null;
  readonly reply: StartTaskReply;
  readonly messages: ReadonlyArray<ChatMessage>;
}): StartTaskHold | null {
  if (!input.switchOn) return "switched_off";
  const senderOf = (messageId: string | null) => {
    const message = input.messages.find(
      (candidate) =>
        candidate.role === "user" && candidate.messageId === messageId,
    );
    return message?.role === "user" ? message.sender : null;
  };
  const starter = senderOf(input.userMessageId);
  const steerers = input.reply.records.flatMap((record) =>
    record.blocks.flatMap((block) =>
      block.type === "steer"
        ? [block.sender ?? senderOf(block.messageId)]
        : [],
    ),
  );
  if (starter?.type === "agent") return "from_agent";
  if (steerers.some((sender) => sender?.type === "agent")) {
    return "agent_joined";
  }
  // A message by nobody known is not theirs.
  const own = [starter, ...steerers].every(
    (sender) =>
      sender?.type === "user" && sender.userId === input.signedInUserId,
  );
  return own ? null : "not_from_person";
}

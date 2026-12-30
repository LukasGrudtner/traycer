import { assistantTurnKey } from "@traycer/protocol/persistence/chat-transcript/fork-boundary";
import { personMessageOf } from "@traycer/protocol/persistence/chat-transcript/person-message";
import type { ProjectTaskRequest } from "@/lib/projects/start-project-task";
import {
  readTraycerReplyStartTasks,
  type TraycerReplyStartTask,
} from "@/markdown/traycer-start-task";
import type { ChatSessionState } from "@/stores/chats/chat-session-store";

export type ChatMessage = ChatSessionState["messages"][number];
type AssistantChatMessage = Extract<
  ChatMessage,
  { readonly role: "assistant" }
>;

/** One turn's reply, as far as its start blocks go. */
export interface StartTaskReply {
  /** The turn's id, or a key of its own for a record that has none. */
  readonly turnKey: string;
  /** The id of the turn's last record, which is what its row carries. */
  readonly messageId: string;
  readonly records: ReadonlyArray<AssistantChatMessage>;
  readonly requests: ReadonlyArray<TraycerReplyStartTask>;
}

export function startTaskReplyOfTurn(
  messages: ReadonlyArray<ChatMessage>,
  turnKey: string,
): StartTaskReply | null {
  const records = messages.filter(
    (message): message is AssistantChatMessage =>
      message.role === "assistant" && assistantTurnKey(message) === turnKey,
  );
  const last = records.at(-1);
  if (last === undefined) return null;
  const blocks = records
    .flatMap((record) => record.blocks)
    .filter((block) => (block.parentBlockId ?? null) === null);
  // A bot answers the person through a tool call, not in its own text. What
  // was sent wins, so a block written in both places is asked for once.
  const sent = readTraycerReplyStartTasks(blocks.flatMap(sentToPerson));
  return {
    turnKey,
    messageId: last.messageId,
    records,
    requests:
      sent.length > 0
        ? sent
        : readTraycerReplyStartTasks(blocks.flatMap(ownText)),
  };
}

type AssistantBlock = AssistantChatMessage["blocks"][number];

/** The agent's own text: not a tool's, a notice's or a browser session's. */
function ownText(block: AssistantBlock) {
  return block.type === "text" &&
    block.browserSession === undefined &&
    block.providerNotice === null
    ? [{ blockId: block.blockId, markdown: block.text }]
    : [];
}

/** A call's message to the person, when it reached them. */
function sentToPerson(block: AssistantBlock) {
  const message = block.type === "tool_call" ? personMessageOf(block) : null;
  return message?.reached === true
    ? [{ blockId: block.blockId, markdown: message.text }]
    : [];
}

/** What one block asks for, the same from the watcher and from its card. */
export function projectTaskDetails(input: {
  readonly reply: StartTaskReply;
  readonly request: TraycerReplyStartTask;
  readonly settings: ProjectTaskRequest["settings"];
}): Omit<ProjectTaskRequest, "projectId" | "mainChat"> {
  const { reply, request, settings } = input;
  const { title, brief, branch, labelNames, folderNames } = request.task;
  return {
    messageId: reply.messageId,
    blockIndex: request.blockIndex,
    title,
    brief,
    branch,
    labelNames,
    folderNames,
    settings,
  };
}

/** The settings the main chat would send its next message with. */
export function mainChatRunSettings(
  chat: Pick<ChatSessionState, "currentComposerSettings" | "chat">,
): ProjectTaskRequest["settings"] | null {
  return chat.currentComposerSettings ?? chat.chat?.settings ?? null;
}

export function startTaskReplyWithBlock(
  messages: ReadonlyArray<ChatMessage>,
  blockId: string,
): StartTaskReply | null {
  const record = messages.findLast(
    (message): message is AssistantChatMessage =>
      message.role === "assistant" &&
      message.blocks.some((block) => block.blockId === blockId),
  );
  return record === undefined
    ? null
    : startTaskReplyOfTurn(messages, assistantTurnKey(record));
}

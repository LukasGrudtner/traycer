import { describe, expect, it } from "vitest";
import {
  startTaskReplyOfTurn,
  startTaskReplyWithBlock,
  type ChatMessage,
} from "@/lib/projects/start-task-reply";

type AssistantBlock = Extract<
  ChatMessage,
  { readonly role: "assistant" }
>["blocks"][number];
type ToolCallBlock = Extract<AssistantBlock, { readonly type: "tool_call" }>;

const TURN_ID = "turn-1";

function startBlock(title: string): string {
  return `<TRAYCER_START_TASK>\ntitle: ${title}\n\nDo ${title}.\n</TRAYCER_START_TASK>`;
}

function textBlock(blockId: string, text: string): AssistantBlock {
  return {
    type: "text",
    blockId,
    status: "completed",
    timestamp: 4,
    text,
    providerNotice: null,
  };
}

/** A bot's message to the person, as the host records it. */
function sentBlock(
  blockId: string,
  message: string,
  overrides: Partial<ToolCallBlock>,
): AssistantBlock {
  return {
    type: "tool_call",
    blockId,
    status: "completed",
    timestamp: 4,
    toolName: "traycer_reply",
    inputSummary: null,
    inputDetail: null,
    taskTodoItems: null,
    error: null,
    agentMessageSend: {
      receiverAgentId: "person",
      message,
      responseId: null,
      expectReply: false,
    },
    agentMessageReceipt: null,
    ...overrides,
  } as ToolCallBlock;
}

function replyWith(
  blocks: ReadonlyArray<AssistantBlock>,
): ReadonlyArray<ChatMessage> {
  return [
    {
      role: "assistant",
      messageId: "reply-1",
      turnId: TURN_ID,
      blocks,
    } as ChatMessage,
  ];
}

function titles(blocks: ReadonlyArray<AssistantBlock>): string[] {
  const reply = startTaskReplyOfTurn(replyWith(blocks), TURN_ID);
  return (reply?.requests ?? []).map((request) => request.task.title);
}

describe("start blocks of a reply", () => {
  it("reads the message a bot sent the person", () => {
    const blocks = [
      textBlock("text-1", "Working on it."),
      sentBlock("traycer_reply:1", startBlock("sent"), {}),
    ];
    expect(titles(blocks)).toEqual(["sent"]);
    expect(
      startTaskReplyWithBlock(replyWith(blocks), "traycer_reply:1")?.requests[0]
        ?.textBlockId,
    ).toBe("traycer_reply:1");
  });

  it("asks once for a block written both as text and as a message", () => {
    expect(
      titles([
        textBlock("text-1", startBlock("sent")),
        sentBlock("traycer_reply:1", startBlock("sent"), {}),
      ]),
    ).toEqual(["sent"]);
  });

  it("still reads the reply's own text when the message has no block", () => {
    expect(
      titles([
        textBlock("text-1", startBlock("written")),
        sentBlock("traycer_reply:1", "Done.", {}),
      ]),
    ).toEqual(["written"]);
  });

  it("ignores a message that did not reach the person", () => {
    expect(
      titles([
        sentBlock("traycer_reply:1", startBlock("refused"), {
          status: "errored",
        }),
      ]),
    ).toEqual([]);
  });

  it("ignores a send to another agent and a subagent's message", () => {
    expect(
      titles([
        sentBlock("send-1", "", {
          agentMessageSend: {
            receiverAgentId: "other-agent",
            message: startBlock("to an agent"),
            responseId: null,
            expectReply: false,
          },
        }),
        sentBlock("traycer_reply:2", startBlock("from a subagent"), {
          parentBlockId: "subagent-1",
        }),
      ]),
    ).toEqual([]);
  });
});

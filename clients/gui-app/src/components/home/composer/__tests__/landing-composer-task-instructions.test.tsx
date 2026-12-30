/**
 * The instruction block in the first message of a task started from the New
 * Task composer, through the real composer, its real send actions and the real
 * stores; the create request is the harness's.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  editComposerContent,
  mountComposer,
  payloadAt,
  prepareComposerContent,
  sharedComposerMocks,
} from "./landing-composer-real-actions-harness";
import { withAddedBlocks } from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import { draftRuntimeRegistry } from "@/stores/home/draft-runtime-registry";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

const { createEpic } = sharedComposerMocks();

const INSTRUCTIONS = buildTaskInstructionsBlock(true);

/** A new id each test: a deleted draft's id is retired and is not drawn again. */
let draftCount = 0;

function message(text: string): JsonContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

/** Sends `content` as a new task and returns the create request. */
async function sendTask(content: JsonContent): Promise<unknown> {
  const draftId = `instructions-draft-${String(++draftCount)}`;
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  mountComposer(draftId, null);
  await prepareComposerContent();
  editComposerContent(content);
  act(() => {
    draftRuntimeRegistry.flush(draftId);
  });
  fireEvent.click(screen.getByRole("button", { name: "Submit landing" }));
  await waitFor(() => {
    expect(createEpic).toHaveBeenCalledTimes(1);
  });
  return createEpic.mock.calls[0]?.[0];
}

function sentContent(request: unknown): unknown {
  return payloadAt(request, ["chat", "initialMessage", "content"]);
}

function handedOff(): ReadonlyArray<JsonContent> {
  return Object.values(useInitialChatHandoffStore.getState().handoffs).map(
    (handoff) => handoff.content,
  );
}

afterEach(() => {
  useInitialChatHandoffStore.getState().resetForTests();
  useSettingsStore.setState({ suggestMarkingTasksDone: true });
});

describe("a new task's first message", () => {
  it("carries the instruction block ahead of the message, and the prompt does not", async () => {
    useSettingsStore.setState({ suggestMarkingTasksDone: true });
    const typed = message("ship it");

    const request = await sendTask(typed);

    const expected = withAddedBlocks(typed, [INSTRUCTIONS]);
    expect(sentContent(request)).toEqual(expected);
    expect(handedOff()).toEqual([expected]);
    expect(payloadAt(request, ["epic", "initialUserPrompt"])).toBe("ship it");
  });

  it("is sent as typed with the setting off", async () => {
    useSettingsStore.setState({ suggestMarkingTasksDone: false });
    const typed = message("ship it");

    const request = await sendTask(typed);

    expect(sentContent(request)).toEqual(typed);
    expect(handedOff()).toEqual([typed]);
  });

  it("keeps a command first, with the block after it", async () => {
    useSettingsStore.setState({ suggestMarkingTasksDone: true });

    const sent = sentContent(await sendTask(message("/review diff")));

    const instructions =
      withAddedBlocks({ type: "doc", content: [] }, [INSTRUCTIONS]).content ??
      [];
    expect(sent).toMatchObject({
      content: [
        { content: [{ type: "slashCommand" }, { text: " diff" }] },
        ...instructions,
      ],
    });
  });
});

/**
 * The instruction block in the first message of a task started from the New
 * Task composer, through the real composer, send actions and stores.
 */
import {
  createTerminalAgent,
  creates,
  doc,
  nextDraftId,
  renderStartPage,
  send,
  sentContent,
  setUpComposerWorld,
  startTerminalAgent,
  tearDownComposerWorld,
  valueAt,
  write,
} from "./project-composer-harness";
import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { withAddedBlocks } from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

const PROJECT = projectFixture({ instructions: "Use pnpm." });
const CONTEXT = buildProjectContextBlock(PROJECT);
const INSTRUCTIONS = buildTaskInstructionsBlock(true);

function openDraft(projectId: string | null): void {
  const draftId = nextDraftId();
  useLandingDraftStore.getState().createDraftWithId(draftId, null);
  if (projectId !== null) setLandingDraftProject(draftId, projectId);
  renderStartPage(draftId, null);
}

/** Sends `message` and returns the request the create made. */
async function sendTask(message: JsonContent): Promise<unknown> {
  write(message);
  await send();
  await waitFor(() => {
    expect(creates()).toHaveLength(1);
  });
  return creates()[0];
}

function handedOff(): ReadonlyArray<JsonContent> {
  return Object.values(useInitialChatHandoffStore.getState().handoffs).map(
    (handoff) => handoff.content,
  );
}

/** The paragraphs `texts` are sent as. */
function paragraphsOf(texts: ReadonlyArray<string | null>) {
  return withAddedBlocks({ type: "doc", content: [] }, texts).content;
}

beforeEach(() => {
  setUpComposerWorld();
  useProjectsStore.setState({ projects: [PROJECT] });
});

afterEach(tearDownComposerWorld);

describe.each([
  { where: "with no project", projectId: null, context: null },
  { where: "in a project", projectId: "project-a", context: CONTEXT },
])("a new task $where", ({ projectId, context }) => {
  it("carries the instruction block ahead of the message, after any context", async () => {
    useSettingsStore.setState({ suggestMarkingTasksDone: true });
    openDraft(projectId);
    const message = doc(["ship it"]);

    const payload = await sendTask(message);

    const expected = withAddedBlocks(message, [context, INSTRUCTIONS]);
    expect(sentContent(payload)).toEqual(expected);
    expect(handedOff()).toEqual([expected]);
    expect(valueAt(payload, ["epic", "initialUserPrompt"])).toBe("ship it");
  });

  it("is sent as before with the setting off", async () => {
    openDraft(projectId);
    const message = doc(["ship it"]);

    const payload = await sendTask(message);

    const expected = withAddedBlocks(message, [context]);
    expect(sentContent(payload)).toEqual(expected);
    expect(handedOff()).toEqual([expected]);
  });

  it.each([
    { opens: "a command", first: "/review the diff", type: "slashCommand" },
    { opens: "a skill", first: "$deploy now", type: "text" },
  ])(
    "keeps $opens first, with the blocks after it",
    async ({ first, type }) => {
      useSettingsStore.setState({ suggestMarkingTasksDone: true });
      openDraft(projectId);

      const payload = await sendTask(doc([first]));

      const sent = sentContent(payload);
      expect(valueAt(sent, ["content", "0", "content", "0", "type"])).toBe(
        type,
      );
      expect(valueAt(sent, ["content"])).toEqual([
        valueAt(sent, ["content", "0"]),
        ...(paragraphsOf([context, INSTRUCTIONS]) ?? []),
      ]);
    },
  );
});

describe("a terminal agent's first prompt", () => {
  it("is untouched with the setting on", async () => {
    useSettingsStore.setState({ suggestMarkingTasksDone: true });
    openDraft(null);
    write(doc(["ship it"]));

    startTerminalAgent();

    await waitFor(() => {
      expect(createTerminalAgent).toHaveBeenCalledTimes(1);
    });
    expect(
      JSON.stringify([createTerminalAgent.mock.calls, creates()]),
    ).not.toContain("task-instructions");
  });
});

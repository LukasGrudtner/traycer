/**
 * The project context a marked draft sends: added by the real submit hook over
 * the real draft and projects stores, and turned back into the mark when a
 * send is handed back.
 */
import { splitAddedBlocks } from "@/lib/composer/added-blocks";
import { createRef } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createComposerPickerStore } from "../picker/composer-picker-store";
import type { ComposerPromptEditorHandle } from "../composer-prompt-editor";
import {
  useChatComposerSubmit,
  type ChatComposerSideChatInput,
} from "../use-chat-composer-submit";
import type { ChatComposerSubmitInput } from "../chat-composer";
import { createPromptTextEditorHandle } from "./composer-prompt-editor-handle-fixtures";
import { extractPlainTextFromComposerJSONContent } from "@/lib/composer/tiptap-json-content";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { useComposerDraftStore } from "@/stores/composer/composer-draft-store";
import { createComposerToolbarStore } from "@/stores/composer/composer-toolbar-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const EPIC_ID = "epic-1";
const TASK_ID = "chat-context";
const PROJECT = projectFixture({
  description: "Background",
  tasks: [
    { taskId: EPIC_ID, title: "Task", addedAt: 1, startedByMainChat: false },
  ],
});
const BLOCK = buildProjectContextBlock(PROJECT);

function mountSubmit(
  text: string,
  accept: boolean,
): {
  readonly send: () => void;
  readonly sent: ChatComposerSubmitInput[];
  readonly forked: ChatComposerSideChatInput[];
} {
  const editorRef = createRef<ComposerPromptEditorHandle | null>();
  editorRef.current = createPromptTextEditorHandle(text);
  const pickerStore = createComposerPickerStore();
  const toolbarStore = createComposerToolbarStore({
    purpose: "run",
    reasoningFallback: "model-default",
    seedKey: "project-context-submit-test",
    values: {
      ultracode: false,
      permission: "supervised",
      selection: {
        harnessId: "claude",
        modelSlug: "claude-sonnet",
        profileId: null,
      },
      reasoning: "medium",
      serviceTier: "",
    },
    onSettingsChange: null,
    tuiOnly: false,
    chatLineCarriesAutoMode: null,
    ultracodeCarried: false,
    hostId: null,
  });
  const sent: ChatComposerSubmitInput[] = [];
  const forked: ChatComposerSideChatInput[] = [];
  const { result } = renderHook(() =>
    useChatComposerSubmit({
      taskId: TASK_ID,
      epicId: EPIC_ID,
      editorRef,
      pickerStore,
      toolbarStore,
      activeTurnStatus: null,
      steerCapable: false,
      steerEnabled: true,
      steerProtocolSupported: true,
      getActiveTurnForSteer: () => null,
      hasPendingApprovals: false,
      sendDisabled: false,
      sendDisabledHint: null,
      workspaceBlocked: false,
      imagesUnsupported: false,
      attachmentPreparationPending: false,
      onSubmitMessage: (input) => {
        sent.push(input);
        return accept;
      },
      onSideChat: (input) => {
        forked.push(input);
        return true;
      },
      targetHostId: null,
      queueEditTargetId: null,
      getDraftBlobBridgeSupported: () => false,
    }),
  );
  return {
    send: () => act(() => result.current.submitDraft("enter")),
    sent,
    forked,
  };
}

function mark(): string | null | undefined {
  return useComposerDraftStore.getState().drafts[TASK_ID]
    ?.projectContextProjectId;
}

function markProject(): void {
  useComposerDraftStore
    .getState()
    .setProjectContextProject(TASK_ID, PROJECT.id);
}

function paragraphs(input: {
  readonly content: ChatComposerSubmitInput["content"];
}) {
  return (input.content.content ?? []).map((node) =>
    extractPlainTextFromComposerJSONContent({ type: "doc", content: [node] }),
  );
}

beforeEach(() => {
  useProjectsStore.setState({ projects: [PROJECT] });
  markProject();
});

afterEach(() => {
  cleanup();
  useComposerDraftStore.setState({ drafts: {} });
  useProjectsStore.setState({ projects: [] });
  vi.restoreAllMocks();
});

describe("a send from a draft marked with project context", () => {
  it("carries the block first, keeps it out of the text, and clears the mark for the next send", () => {
    const first = mountSubmit("Fix the bug", true);

    first.send();

    expect(paragraphs(first.sent[0])).toEqual([BLOCK, "Fix the bug"]);
    expect(first.sent[0].contentText).toBe("Fix the bug");
    expect(first.sent[0].attachments).toEqual([]);
    expect(mark()).toBeNull();

    const second = mountSubmit("And the other one", true);
    second.send();

    expect(paragraphs(second.sent[0])).toEqual(["And the other one"]);
  });

  it.each(["/review this", "$deploy now"])(
    "keeps %s first and puts the block last",
    (text) => {
      const composer = mountSubmit(text, true);

      composer.send();

      expect(paragraphs(composer.sent[0])).toEqual([text, BLOCK]);
    },
  );

  it.each([
    { after: "the task left its project", projects: [] },
    {
      after: "its project was archived",
      projects: [{ ...PROJECT, archived: true }],
    },
    {
      after: "the task moved to another project",
      projects: [{ ...PROJECT, id: "project-b", name: "Project B" }],
    },
  ])("sends no block once $after", ({ projects }) => {
    useProjectsStore.setState({ projects });
    const composer = mountSubmit("Fix the bug", true);

    composer.send();

    expect(paragraphs(composer.sent[0])).toEqual(["Fix the bug"]);
  });

  it("keeps the mark when the send is refused", () => {
    const composer = mountSubmit("Fix the bug", false);

    composer.send();

    expect(composer.sent).toHaveLength(1);
    expect(mark()).toBe(PROJECT.id);
  });

  it("gets the text and the mark back when an accepted send is handed back", () => {
    const composer = mountSubmit("Fix the bug", true);
    composer.send();
    const restore = composer.sent[0].restore;

    useComposerDraftStore
      .getState()
      .replaceDraft(TASK_ID, restore.content, null);

    const draft = useComposerDraftStore.getState().drafts[TASK_ID];
    expect(
      extractPlainTextFromComposerJSONContent(
        draft?.content ?? { type: "doc" },
      ),
    ).toBe("Fix the bug");
    expect(splitAddedBlocks(draft?.content ?? { type: "doc" }).blocks).toEqual(
      [],
    );
    expect(mark()).toBe(PROJECT.id);
  });

  it("gives a /btw question the block, which uses up the mark", () => {
    const composer = mountSubmit("/btw why is it slow?", true);

    composer.send();

    expect(paragraphs(composer.forked[0])).toEqual([BLOCK, "why is it slow?"]);
    expect(composer.sent).toEqual([]);
    expect(mark()).toBeNull();
  });

  it("sends a bare /btw without the block and keeps the mark for this chat", () => {
    const composer = mountSubmit("/btw ", true);

    composer.send();

    expect(splitAddedBlocks(composer.forked[0].content).blocks).toEqual([]);
    expect(composer.sent).toEqual([]);
    expect(mark()).toBe(PROJECT.id);
  });
});

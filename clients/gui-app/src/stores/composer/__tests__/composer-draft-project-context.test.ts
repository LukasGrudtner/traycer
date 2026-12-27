/** A chat draft's "the next send carries project context" mark. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";

import { carryComposerDraft } from "@/lib/drafts/carry-composer-draft";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { withAddedBlocks } from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import {
  readComposerDraftSnapshot,
  useComposerDraftStore,
} from "@/stores/composer/composer-draft-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const STORAGE_KEY = "traycer-gui-app:composer-drafts";
const PROJECT = projectFixture({ description: "Background" });
const TYPED: JsonContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
};
const CARRYING = withAddedBlocks(TYPED, [buildProjectContextBlock(PROJECT)]);

function mark(chatId: string): string | null {
  return readComposerDraftSnapshot(chatId).projectContextProjectId;
}

beforeEach(() => {
  useProjectsStore.setState({ projects: [PROJECT] });
});

afterEach(() => {
  window.localStorage.clear();
  useComposerDraftStore.setState({
    drafts: {},
    pendingSubmittedDraftDeletes: {},
  });
  useProjectsStore.setState({ projects: [] });
});

describe("composer draft project context mark", () => {
  it("replaceDraft keeps a handed-back block out of the document and marks the project it names", () => {
    useComposerDraftStore.getState().replaceDraft("chat", CARRYING, null);

    expect(readComposerDraftSnapshot("chat").content).toEqual(TYPED);
    expect(mark("chat")).toBe(PROJECT.id);
  });

  it.each([
    { where: "gone", projects: [] },
    { where: "archived", projects: [{ ...PROJECT, archived: true }] },
  ])(
    "replaceDraft leaves the draft unmarked when the named project is $where",
    ({ projects }) => {
      useProjectsStore.setState({ projects });
      useComposerDraftStore
        .getState()
        .setProjectContextProject("chat", "project-other");

      useComposerDraftStore.getState().replaceDraft("chat", CARRYING, null);

      expect(readComposerDraftSnapshot("chat").content).toEqual(TYPED);
      expect(mark("chat")).toBeNull();
    },
  );

  it("replaceDraft drops an instruction block and marks no project for it", () => {
    useComposerDraftStore
      .getState()
      .replaceDraft(
        "chat",
        withAddedBlocks(TYPED, [buildTaskInstructionsBlock(true)]),
        null,
      );

    expect(readComposerDraftSnapshot("chat").content).toEqual(TYPED);
    expect(mark("chat")).toBeNull();
  });

  it("replaceDraft keeps a person's own task-instructions paragraph", () => {
    const own: JsonContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "<task-instructions>" },
            { type: "hardBreak" },
            { type: "text", text: "Use tabs." },
            { type: "hardBreak" },
            { type: "text", text: "</task-instructions>" },
          ],
        },
        ...(TYPED.content ?? []),
      ],
    };

    useComposerDraftStore.getState().replaceDraft("chat", own, null);

    expect(readComposerDraftSnapshot("chat").content).toEqual(own);
  });

  it("clearDraft unmarks", () => {
    useComposerDraftStore
      .getState()
      .setProjectContextProject("chat", PROJECT.id);

    useComposerDraftStore.getState().clearDraft("chat");

    expect(mark("chat")).toBeNull();
  });

  it.each([
    { stored: PROJECT.id, hydrated: PROJECT.id },
    { stored: true, hydrated: null },
  ])(
    "hydrates a stored mark of $stored as $hydrated",
    async ({ stored, hydrated }) => {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 1,
          state: {
            drafts: {
              chat: {
                content: TYPED,
                selection: null,
                projectContextProjectId: stored,
              },
            },
          },
        }),
      );

      await useComposerDraftStore.persist.rehydrate();

      expect(mark("chat")).toBe(hydrated);
    },
  );

  it.each([
    { source: PROJECT.id, target: null },
    { source: null, target: PROJECT.id },
  ])(
    "carryComposerDraft gives the continuing chat the source's mark ($source)",
    ({ source, target }) => {
      const store = useComposerDraftStore.getState();
      store.replaceDraft("from", TYPED, null);
      store.setProjectContextProject("from", source);
      store.setProjectContextProject("to", target);

      carryComposerDraft("from", "to");

      expect(mark("to")).toBe(source);
    },
  );
});

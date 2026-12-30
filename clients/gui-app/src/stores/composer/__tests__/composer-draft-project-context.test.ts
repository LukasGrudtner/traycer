/** A chat draft's mark for the project context file. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { carryComposerDraft } from "@/lib/drafts/carry-composer-draft";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  readComposerDraftSnapshot,
  useComposerDraftStore,
} from "@/stores/composer/composer-draft-store";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const PROJECT = projectFixture({ description: "Background" });
const CHAT = { epicId: "task-1", chatId: "chat-1" };
const FROM = { epicId: "task-1", chatId: "chat-from" };
const TO = { epicId: "task-1", chatId: "chat-to" };
const TYPED: JsonContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
};

/** A message as the 1.5 app sent it, with the context as its first paragraph. */
function sentBy15(projectName: string): JsonContent {
  const lines = [
    "<project-context>",
    "This task belongs to the project below. This is its background.",
    "",
    `# Project: ${projectName}`,
    "</project-context>",
  ];
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: lines.flatMap((text, index) => [
          ...(index === 0 ? [] : [{ type: "hardBreak" }]),
          ...(text === "" ? [] : [{ type: "text", text }]),
        ]),
      },
      ...(TYPED.content ?? []),
    ],
  };
}

function mark(address: typeof CHAT): {
  readonly projectId: string | undefined;
  readonly hash: string | undefined;
} {
  const draft = readComposerDraftSnapshot(address);
  return {
    projectId: draft.projectContextProjectId,
    hash: draft.projectContextHash,
  };
}

beforeEach(() => {
  // Drafts are saved for, and restored to, a signed-in person.
  useAuthStore.setState({
    status: "signed-in",
    contextMetadata: { userId: "alice", username: "alice" },
  });
  useProjectsStore.setState({ projects: [PROJECT] });
});

afterEach(() => {
  useAuthStore.getState().setSignedOut();
  window.localStorage.clear();
  useComposerDraftStore.setState({
    drafts: {},
    pendingSubmittedDraftDeletes: {},
  });
  useProjectsStore.setState({ projects: [] });
});

describe("composer draft project context mark", () => {
  it("replaceDraft drops a 1.5 block and marks the project it names", () => {
    useComposerDraftStore
      .getState()
      .replaceDraft(CHAT, sentBy15(PROJECT.name), null);

    expect(readComposerDraftSnapshot(CHAT).content).toEqual(TYPED);
    expect(mark(CHAT)).toEqual({ projectId: PROJECT.id, hash: undefined });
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
        .replaceDraft(CHAT, sentBy15(PROJECT.name), null);

      expect(readComposerDraftSnapshot(CHAT).content).toEqual(TYPED);
      expect(mark(CHAT).projectId).toBeUndefined();
    },
  );

  it("saves the mark with the draft and reads it back", async () => {
    const store = useComposerDraftStore.getState();
    store.replaceDraft(CHAT, TYPED, null);
    store.setProjectContext(CHAT, PROJECT.id, "file-hash");
    const saved = Object.entries({ ...window.localStorage });
    useComposerDraftStore.setState({ drafts: {} });
    window.localStorage.clear();
    for (const [key, value] of saved) {
      window.localStorage.setItem(key, String(value));
    }

    await useComposerDraftStore.persist.rehydrate();

    expect(mark(CHAT)).toEqual({ projectId: PROJECT.id, hash: "file-hash" });
  });

  it("carryComposerDraft gives the continuing chat the source's mark", () => {
    const store = useComposerDraftStore.getState();
    store.replaceDraft(FROM, TYPED, null);
    store.setProjectContext(FROM, PROJECT.id, "file-hash");

    carryComposerDraft(FROM, TO);

    expect(mark(TO)).toEqual({ projectId: PROJECT.id, hash: "file-hash" });
  });
});

/** A chat draft's "the next send carries project context" mark. */
import { afterEach, describe, expect, it } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";

import { carryComposerDraft } from "@/lib/drafts/carry-composer-draft";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  buildProjectContextBlock,
  withProjectContext,
} from "@/lib/projects/project-context-block";
import {
  readComposerDraftSnapshot,
  useComposerDraftStore,
} from "@/stores/composer/composer-draft-store";

const STORAGE_KEY = "traycer-gui-app:composer-drafts";
const TYPED: JsonContent = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }],
};
const CARRYING = withProjectContext(
  TYPED,
  buildProjectContextBlock(projectFixture({ description: "Background" })),
);

afterEach(() => {
  window.localStorage.clear();
  useComposerDraftStore.setState({
    drafts: {},
    pendingSubmittedDraftDeletes: {},
  });
});

describe("composer draft project context mark", () => {
  it("replaceDraft keeps a handed-back block out of the document and marks the draft", () => {
    useComposerDraftStore.getState().replaceDraft("chat", CARRYING, null);

    const draft = readComposerDraftSnapshot("chat");
    expect(draft.content).toEqual(TYPED);
    expect(draft.includesProjectContext).toBe(true);
  });

  it("clearDraft unmarks", () => {
    useComposerDraftStore.getState().setProjectContextIncluded("chat", true);

    useComposerDraftStore.getState().clearDraft("chat");

    expect(readComposerDraftSnapshot("chat").includesProjectContext).toBe(
      false,
    );
  });

  it("keeps the mark through a reload", async () => {
    useComposerDraftStore.getState().replaceDraft("chat", CARRYING, null);
    const persisted = window.localStorage.getItem(STORAGE_KEY);
    if (persisted === null) throw new Error("the draft was not persisted");
    useComposerDraftStore.setState({ drafts: {} });
    window.localStorage.setItem(STORAGE_KEY, persisted);

    await useComposerDraftStore.persist.rehydrate();

    expect(readComposerDraftSnapshot("chat").includesProjectContext).toBe(true);
  });

  it.each([true, false])(
    "carryComposerDraft gives the continuing chat the source's mark (%s)",
    (marked) => {
      const store = useComposerDraftStore.getState();
      store.replaceDraft("from", TYPED, null);
      store.setProjectContextIncluded("from", marked);
      store.setProjectContextIncluded("to", !marked);

      carryComposerDraft("from", "to");

      expect(readComposerDraftSnapshot("to").includesProjectContext).toBe(
        marked,
      );
    },
  );
});

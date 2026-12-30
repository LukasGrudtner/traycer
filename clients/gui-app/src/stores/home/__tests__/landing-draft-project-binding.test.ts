import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DraftDocument } from "@traycer/protocol/host";
import type { LandingProjectBinding } from "@/lib/projects/landing-project-binding";
import type {
  DesktopPerWindowLandingDraft,
  DesktopPerWindowSnapshot,
  DesktopPerWindowStatePatch,
} from "@/lib/windows/types";
import {
  applyLandingDraftDesktopProjection,
  applyLandingHostDocument,
  EMPTY_LANDING_DRAFT_CONTENT,
  landingDraftProjectBinding,
  setLandingDraftDesktopProjectionBridge,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import {
  browserLandingDraftKey,
  installBrowserDraftOwner,
} from "@/stores/home/__tests__/browser-draft-storage.fixture";

const BINDING: LandingProjectBinding = {
  projectId: "project-a",
  includeContext: false,
  context: { projectId: "project-a", hash: "context-hash" },
  applied: {
    hostId: "host-a",
    harnessId: "codex",
    model: "gpt-project",
    reasoningEffort: "high",
    permissionMode: null,
    replaced: null,
  },
  picked: {
    model: false,
    reasoningEffort: false,
    permissionMode: true,
    folders: ["host-a:/work/app"],
    folderList: false,
  },
};

/** A new id each time: a deleted draft's id is retired and is not drawn again. */
let draftCount = 0;

function nextDraftId(): string {
  draftCount += 1;
  return `binding-draft-${String(draftCount)}`;
}

function boundDraft(): string {
  const draftId = nextDraftId();
  const state = useLandingDraftStore.getState();
  state.createDraftWithId(draftId, null);
  state.setDraftProjectBinding(draftId, BINDING);
  return draftId;
}

function bindingOf(draftId: string): LandingProjectBinding | null {
  return landingDraftProjectBinding(useLandingDraftStore.getState(), draftId);
}

function hostDocument(
  draftId: string,
  supersedes: string | null,
): DraftDocument {
  return {
    draftId,
    kind: "landing",
    target: { epicId: null, chatId: null, blockId: null },
    revision: 2,
    lastTouchedAt: 2,
    workspace: null,
    supersedes,
    ownerHostId: "host-a",
    origin: "own",
    adoption: { state: "adopted", hostId: "host-a" },
    publication: {
      status: "unpublished",
      lastPublishedAt: null,
      publishedRevision: null,
      halted: null,
    },
    portable: {
      content: EMPTY_LANDING_DRAFT_CONTENT,
      selection: null,
      runSettings: null,
      composerMode: "chat",
      blobHashes: [],
      closed: false,
    },
  };
}

function windowSnapshot(
  landingDrafts: ReadonlyArray<DesktopPerWindowLandingDraft>,
): DesktopPerWindowSnapshot {
  return {
    epicTabs: [],
    activeTabId: null,
    canvasByTabId: {},
    landingDrafts,
    activeLandingDraftId: null,
  };
}

function reset(): void {
  setLandingDraftDesktopProjectionBridge(null);
  useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
  window.localStorage.clear();
}

beforeEach(reset);
afterEach(reset);

describe("a Start page draft's project", () => {
  it("survives a reload", async () => {
    installBrowserDraftOwner("alice");
    const draftId = boundDraft();
    const key = browserLandingDraftKey();
    const stored = window.localStorage.getItem(key);
    if (stored === null) throw new Error("expected persisted drafts");
    useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
    window.localStorage.setItem(key, stored);

    await useLandingDraftStore.persist.rehydrate();

    expect(bindingOf(draftId)).toEqual(BINDING);
  });

  it("waits for the draft of a page that has none, which takes it", () => {
    const draftId = nextDraftId();
    useLandingDraftStore.getState().setDraftProjectBinding(draftId, BINDING);
    expect(useLandingDraftStore.getState().drafts).toEqual([]);
    expect(bindingOf(draftId)).toEqual(BINDING);

    useLandingDraftStore.getState().createDraftWithId(draftId, null);

    expect(useLandingDraftStore.getState().drafts[0].projectBinding).toEqual(
      BINDING,
    );
    expect(useLandingDraftStore.getState().unmintedProjectBindings).toEqual({});
  });

  it("goes with a forked draft", () => {
    const draftId = boundDraft();

    useLandingDraftStore.getState().forkDraft(draftId, "forked-draft");

    expect(bindingOf("forked-draft")).toEqual(BINDING);
  });

  it("is kept through the host's echo of the same draft", () => {
    const draftId = boundDraft();

    applyLandingHostDocument(
      hostDocument(draftId, null),
      EMPTY_LANDING_DRAFT_CONTENT,
    );

    expect(useLandingDraftStore.getState().drafts[0].hostRevision).toBe(2);
    expect(bindingOf(draftId)).toEqual(BINDING);
  });

  it("is taken over by the host row that supersedes the draft", () => {
    const draftId = boundDraft();
    const successorId = nextDraftId();

    applyLandingHostDocument(
      hostDocument(successorId, draftId),
      EMPTY_LANDING_DRAFT_CONTENT,
    );

    expect(bindingOf(successorId)).toEqual(BINDING);
  });

  it("reaches the window's projection and comes back from it", () => {
    const projected: DesktopPerWindowStatePatch[] = [];
    setLandingDraftDesktopProjectionBridge({
      update: (patch) => {
        projected.push(patch);
        return Promise.resolve();
      },
      flush: () => Promise.resolve(),
      dispose: () => undefined,
    });
    const draftId = boundDraft();
    setLandingDraftDesktopProjectionBridge(null);
    useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
    // The draft as main holds its binding: created, then each edit of it.
    let main: DesktopPerWindowLandingDraft | null = null;
    for (const edit of projected.flatMap(
      (patch) => patch.landingDraftEdits ?? [],
    )) {
      if (edit.kind === "create") main = edit.draft;
      if (edit.kind !== "set" || main === null) continue;
      const binding = edit.fields.projectBinding;
      // `null` takes the field away; an edit without it leaves it.
      if (binding !== undefined) {
        main = { ...main, projectBinding: binding ?? undefined };
      }
    }
    if (main === null) throw new Error("expected a projected draft");

    applyLandingDraftDesktopProjection(windowSnapshot([main]));

    expect(bindingOf(draftId)).toEqual(BINDING);
  });

  it("is dropped from every draft, made or not, when the project is released", () => {
    const draftId = boundDraft();
    const unminted = nextDraftId();
    useLandingDraftStore.getState().setDraftProjectBinding(unminted, BINDING);
    const other = boundDraft();
    useLandingDraftStore.getState().setDraftProjectBinding(other, {
      ...BINDING,
      projectId: "project-b",
    });

    useLandingDraftStore
      .getState()
      .releaseDraftProjects(new Set(["project-a"]));

    // What the person picked stays theirs, in no project.
    const released = {
      projectId: null,
      includeContext: true,
      // Kept, so the file is taken back out of the draft.
      context: BINDING.context,
      applied: null,
      picked: BINDING.picked,
    };
    expect(bindingOf(draftId)).toEqual(released);
    expect(bindingOf(unminted)).toEqual(released);
    expect(bindingOf(other)?.projectId).toBe("project-b");
  });
});

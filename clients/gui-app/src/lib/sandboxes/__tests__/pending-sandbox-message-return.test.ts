import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { withAddedBlocks } from "@/lib/composer/added-blocks";
import { buildTaskInstructionsBlock } from "@/lib/composer/task-instructions-block";
import type { BrowserAnnotationRecord } from "@/lib/browser-view/annotation/browser-annotation-record";
import type { WorktreeIntent } from "@traycer/protocol/host/worktree-schemas";
import {
  buildUnrecordedPromptHandoff,
  type PromptHandoffOutcome,
} from "@/lib/drafts/unrecorded-prompt-handoff";
import {
  pendingSandboxRecoveryDraftId,
  returnPendingSandboxMessage,
  returnPendingSandboxSend,
  returnPendingSandboxSendToDraft,
} from "@/lib/sandboxes/pending-sandbox-send";
import { holdPendingSandboxSendOwnership } from "@/lib/sandboxes/pending-sandbox-send-ownership";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useComposerDraftStore } from "@/stores/composer/composer-draft-store";
import { useStagedSandboxStore } from "@/stores/composer/staged-sandbox-store";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { useNewConversationModalStore } from "@/stores/epics/new-conversation-modal-store";
import { usePendingSandboxSendStore } from "@/stores/sandboxes/pending-sandbox-send-store";
import {
  MESSAGE_CONTENT,
  PICKED_SETTINGS,
  pendingSend,
} from "./pending-send-fixtures";

vi.mock("@/lib/drafts/unrecorded-prompt-handoff", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/drafts/unrecorded-prompt-handoff")
  >()),
  buildUnrecordedPromptHandoff: vi.fn(),
}));

const handoff = vi.mocked(buildUnrecordedPromptHandoff);

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const OCCUPIED_DOC = {
  type: "doc" as const,
  content: [
    {
      type: "paragraph" as const,
      content: [{ type: "text" as const, text: "keep my newer draft" }],
    },
  ],
};

/**
 * Cancelling a pending message to an existing chat returns it asynchronously:
 * to that chat's own composer when it is free (with the sidecars and a
 * qualification of what the pending send carried that cannot return), or
 * through the unrecorded-prompt handoff to a saved draft when it is not.
 * Real stores throughout; a focused file because the handoff and the image
 * reads are the only boundaries it may need to hold.
 */

const CHAT_ID = "existing-chat";
const SEND_ID = "send-1";

const ANNOTATION: BrowserAnnotationRecord = {
  kind: "browser-annotation",
  annotationId: "annotation-1",
  tabId: "tab-1",
  sessionId: "session-1",
  origin: "https://example.test",
  pageUrl: "https://example.test/page",
  pageTitle: "Example",
  source: {
    kind: "browser",
    tabId: "tab-1",
    sessionId: "session-1",
    origin: "https://example.test",
    pageUrl: "https://example.test/page",
    pageTitle: "Example",
  },
  capturedAt: 1,
  comment: "this button",
  counts: { elements: 1, regions: 0, strokes: 0 },
  elements: [],
  imageFileName: "crop.png",
  imageHash: "c".repeat(64),
  droppedElementCount: 0,
};

const INTENT: WorktreeIntent = {
  entries: [
    {
      kind: "worktree",
      scripts: null,
      workspacePath: "/repo",
      repoIdentifier: null,
      isPrimary: true,
      branch: {
        type: "new",
        name: "feat-staged",
        source: "main",
        carryUncommittedChanges: false,
      },
    },
  ],
};

const EMPTY_DOC = { type: "doc" as const, content: [] };
const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");

async function ownedMessageSend(
  request: Parameters<typeof pendingSend>[0]["request"],
): Promise<() => void> {
  useAuthStore
    .getState()
    .setSignedIn(
      { userId: "user-1", userName: "U", email: "u@example.com" },
      { userId: "user-1", username: "U" },
      [],
    );
  usePendingSandboxSendStore
    .getState()
    .add(pendingSend({ id: SEND_ID, request }));
  const owner = holdPendingSandboxSendOwnership(SEND_ID);
  expect(await owner.ready).toBe(true);
  return owner.release;
}

beforeEach(() => {
  handoff.mockReset();
  localStorage.clear();
  usePendingSandboxSendStore.setState({ sends: {} });
  useStagedSandboxStore.setState({ bySurface: {} });
  useProjectsStore.setState({ projects: [] });
  useLandingDraftStore.setState({ drafts: [], activeDraftId: null });
  // clearDraft drops the annotation sidecar too: an earlier case's annotations
  // would otherwise make this composer read as occupied.
  useComposerDraftStore.getState().clearDraft(CHAT_ID);
  useComposerDraftStore.getState().replaceDraft(CHAT_ID, EMPTY_DOC, null);
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (
        _name: string,
        _options: LockOptions,
        callback: () => Promise<void>,
      ) => callback(),
    },
  });
});

afterEach(() => {
  if (originalLocks === undefined) {
    Reflect.deleteProperty(navigator, "locks");
  } else {
    Object.defineProperty(navigator, "locks", originalLocks);
  }
});

describe("returnPendingSandboxMessage into a free chat composer", () => {
  it("returns the text and its annotations to that chat, names the chat, and removes the pending record", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
      browserAnnotations: [ANNOTATION],
    });

    const returned = await returnPendingSandboxMessage(SEND_ID, false, true);

    expect(returned).toMatchObject({ kind: "chat", chatId: CHAT_ID });
    const draft = useComposerDraftStore.getState().drafts[CHAT_ID];
    expect(draft?.content).toEqual(MESSAGE_CONTENT);
    expect(draft?.browserAnnotations).toEqual([ANNOTATION]);
    expect(usePendingSandboxSendStore.getState().sends).toEqual({});
    expect(useLandingDraftStore.getState().drafts).toEqual([]);
    release();
  });

  it("answers the same promise to a second Cancel while the first is still returning", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
    });

    const first = returnPendingSandboxMessage(SEND_ID, false, true);
    const second = returnPendingSandboxMessage(SEND_ID, false, true);

    expect(second).toBe(first);
    await first;
    expect(Object.keys(useComposerDraftStore.getState().drafts)).toContain(
      CHAT_ID,
    );
    release();
  });

  it("never wakes or stages again: a returned message leaves no staged sandbox and no pending record behind", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
      worktreeIntent: INTENT,
    });

    await returnPendingSandboxMessage(SEND_ID, false, true);

    expect(usePendingSandboxSendStore.getState().sends).toEqual({});
    expect(useStagedSandboxStore.getState().bySurface).toEqual({});
    release();
  });
});

describe("returnPendingSandboxMessage qualifies what cannot come back", () => {
  it("appends the staged worktree paths and branch and a re-pick to the restored text, and stages nothing", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
      worktreeIntent: INTENT,
    });

    await returnPendingSandboxMessage(SEND_ID, false, true);

    const rendered = JSON.stringify(
      useComposerDraftStore.getState().drafts[CHAT_ID]?.content,
    );
    expect(rendered).toContain("/repo");
    expect(rendered).toContain("feat-staged");
    expect(rendered.toLowerCase()).toContain("pick");
    expect(useStagedSandboxStore.getState().bySurface).toEqual({});
    release();
  });

  it("leaves a message without a worktree intent unqualified", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
    });

    await returnPendingSandboxMessage(SEND_ID, false, true);

    expect(useComposerDraftStore.getState().drafts[CHAT_ID]?.content).toEqual(
      MESSAGE_CONTENT,
    );
    release();
  });
});

describe("returnPendingSandboxMessage through the unrecorded-prompt handoff", () => {
  it("hands an occupied composer's message over with its stable recovery draft and keeps the pending record until the import and its reads settle", async () => {
    useComposerDraftStore.getState().replaceDraft(CHAT_ID, OCCUPIED_DOC, null);
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
      browserAnnotations: [ANNOTATION],
    });
    const outcome = deferred<PromptHandoffOutcome>();
    const reads = deferred<void>();
    handoff.mockReturnValue(outcome.promise);

    const returning = returnPendingSandboxMessage(SEND_ID, false, true);

    expect(handoff).toHaveBeenCalledTimes(1);
    const input = handoff.mock.calls[0][0];
    expect(input.recovery).toEqual({
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
      settings: PICKED_SETTINGS,
    });
    expect(input.content).toEqual(MESSAGE_CONTENT);
    expect(input.browserAnnotations).toEqual([ANNOTATION]);
    // Held: the record is still the message's only copy.
    expect(usePendingSandboxSendStore.getState().sends[SEND_ID]).toBeDefined();

    outcome.resolve({
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
      readsSettled: reads.promise,
    });
    await Promise.resolve();
    await Promise.resolve();
    // The text is installed but the image reads are not done: still held.
    expect(usePendingSandboxSendStore.getState().sends[SEND_ID]).toBeDefined();

    reads.resolve();
    const returned = await returning;
    expect(returned).toEqual({
      kind: "landing-draft",
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
    });
    expect(usePendingSandboxSendStore.getState().sends).toEqual({});
    release();
  });

  it("a background Stop (saveInDrafts) always takes the handoff, even for an empty composer", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
    });
    handoff.mockResolvedValue({
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
      readsSettled: Promise.resolve(),
    });

    const returned = await returnPendingSandboxMessage(SEND_ID, true, true);

    expect(returned).toEqual({
      kind: "landing-draft",
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
    });
    expect(useComposerDraftStore.getState().drafts[CHAT_ID]?.content).toEqual(
      EMPTY_DOC,
    );
    release();
  });

  it("a second Cancel while the import is held joins the first promise and starts no second handoff", async () => {
    useComposerDraftStore.getState().replaceDraft(CHAT_ID, OCCUPIED_DOC, null);
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
    });
    const outcome = deferred<PromptHandoffOutcome>();
    handoff.mockReturnValue(outcome.promise);

    const first = returnPendingSandboxMessage(SEND_ID, false, true);
    const second = returnPendingSandboxMessage(SEND_ID, false, true);

    expect(second).toBe(first);
    expect(handoff).toHaveBeenCalledTimes(1);
    outcome.resolve({
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
      readsSettled: Promise.resolve(),
    });
    await first;
    expect(usePendingSandboxSendStore.getState().sends).toEqual({});
    release();
  });

  it("persists returnRequested before the import starts, so a reload can resume it", async () => {
    useComposerDraftStore.getState().replaceDraft(CHAT_ID, OCCUPIED_DOC, null);
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
    });
    const outcome = deferred<PromptHandoffOutcome>();
    handoff.mockReturnValue(outcome.promise);

    const returning = returnPendingSandboxMessage(SEND_ID, true, true);

    expect(
      usePendingSandboxSendStore.getState().sends[SEND_ID]?.returnRequested,
    ).toEqual({ saveInDrafts: true, destination: null });
    // Settle it: a per-id return left pending would be joined by every later
    // case that reuses this send id.
    outcome.resolve({
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
      readsSettled: Promise.resolve(),
    });
    await returning;
    release();
  });
  it("a replayed return requested without saving still takes the handoff when a newer draft now holds the composer", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
    });
    usePendingSandboxSendStore.setState((state) => ({
      sends: {
        ...state.sends,
        [SEND_ID]: {
          ...state.sends[SEND_ID],
          returnRequested: { saveInDrafts: false },
        },
      },
    }));
    // The person typed something new after the first request was recorded.
    useComposerDraftStore.getState().replaceDraft(CHAT_ID, OCCUPIED_DOC, null);
    handoff.mockResolvedValue({
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
      readsSettled: Promise.resolve(),
    });

    const returned = await returnPendingSandboxMessage(SEND_ID, false, true);

    expect(handoff).toHaveBeenCalledTimes(1);
    expect(returned).toEqual({
      kind: "landing-draft",
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
    });
    expect(useComposerDraftStore.getState().drafts[CHAT_ID]?.content).toEqual(
      OCCUPIED_DOC,
    );
    release();
  });
  it("an ended send (its host row gone) takes the handoff to a saved draft even for an empty composer", async () => {
    const release = await ownedMessageSend({
      kind: "message",
      chatId: CHAT_ID,
    });
    usePendingSandboxSendStore.setState((state) => ({
      sends: {
        ...state.sends,
        [SEND_ID]: { ...state.sends[SEND_ID], ended: true },
      },
    }));
    handoff.mockResolvedValue({
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
      readsSettled: Promise.resolve(),
    });

    const returned = await returnPendingSandboxMessage(SEND_ID, false, true);

    expect(handoff).toHaveBeenCalledTimes(1);
    expect(returned).toEqual({
      kind: "landing-draft",
      draftId: pendingSandboxRecoveryDraftId(SEND_ID),
    });
    expect(useComposerDraftStore.getState().drafts[CHAT_ID]?.content).toEqual(
      EMPTY_DOC,
    );
    release();
  });
});

const BLOCK =
  "<project-context>\nIntro.\n\n# Project: Project A\n</project-context>";
const WITH_BLOCK = withAddedBlocks(MESSAGE_CONTENT, [BLOCK]);
const BINDING = {
  projectId: "project-a",
  includeContext: true,
  applied: {
    hostId: "host-a",
    harnessId: "codex",
    model: "gpt-project",
    reasoningEffort: "high",
    permissionMode: "full_access",
    replaced: null,
  },
  picked: {
    model: false,
    reasoningEffort: false,
    permissionMode: false,
    folders: [],
    folderList: false,
  },
};

describe("a message sent with project context, given back to its chat", () => {
  it.each([
    { blocks: "both", also: "nothing else", worktreeIntent: null },
    { blocks: "both", also: "a worktree intent", worktreeIntent: INTENT },
    { blocks: "instructions", also: "nothing else", worktreeIntent: null },
    {
      blocks: "instructions",
      also: "a worktree intent",
      worktreeIntent: INTENT,
    },
  ])(
    "shows the typed text, sent with $blocks and $also",
    async ({ blocks, worktreeIntent }) => {
      useAuthStore
        .getState()
        .setSignedIn(
          { userId: "user-1", userName: "U", email: "u@example.com" },
          { userId: "user-1", username: "U" },
          [],
        );
      useProjectsStore.setState({ projects: [projectFixture({})] });
      usePendingSandboxSendStore.getState().add(
        pendingSend({
          id: SEND_ID,
          content: withAddedBlocks(MESSAGE_CONTENT, [
            blocks === "both" ? BLOCK : null,
            buildTaskInstructionsBlock(true),
          ]),
          blocksAdded: true,
          request: {
            kind: "message",
            chatId: CHAT_ID,
            ...(worktreeIntent === null ? {} : { worktreeIntent }),
          },
        }),
      );
      const owner = holdPendingSandboxSendOwnership(SEND_ID);
      expect(await owner.ready).toBe(true);

      await returnPendingSandboxMessage(SEND_ID, false, true);

      const draft = useComposerDraftStore.getState().drafts[CHAT_ID];
      expect(draft?.projectContextProjectId).toBe(
        blocks === "both" ? "project-a" : null,
      );
      expect(JSON.stringify(draft?.content)).not.toContain("project-context");
      expect(JSON.stringify(draft?.content)).not.toContain("task-instructions");
      expect(draft?.content.content?.at(0)).toEqual(
        MESSAGE_CONTENT.content?.at(0),
      );
      owner.release();
    },
  );
});

describe("a message the previous build held, given back", () => {
  it.each([
    {
      to: "the task's new-agent composer",
      giveBack: () => {
        returnPendingSandboxSend(SEND_ID);
        return useNewConversationModalStore.getState().draftPatchesByEpicId[
          "epic-1"
        ]?.content;
      },
    },
    {
      to: "a draft",
      giveBack: () => {
        returnPendingSandboxSendToDraft(SEND_ID);
        return useLandingDraftStore.getState().drafts[0]?.content;
      },
    },
  ])(
    "shows $to the typed text, without the block that build added",
    async ({ giveBack }) => {
      useAuthStore
        .getState()
        .setSignedIn(
          { userId: "user-1", userName: "U", email: "u@example.com" },
          { userId: "user-1", username: "U" },
          [],
        );
      useNewConversationModalStore.setState(
        useNewConversationModalStore.getInitialState(),
        true,
      );
      // That build's record: its own name for the mark, and no `blocksAdded`.
      usePendingSandboxSendStore.getState().add({
        ...pendingSend({ id: SEND_ID, content: WITH_BLOCK }),
        blocksAdded: undefined,
        projectContextAdded: true,
      });
      const owner = holdPendingSandboxSendOwnership(SEND_ID);
      expect(await owner.ready).toBe(true);

      expect(giveBack()).toEqual(MESSAGE_CONTENT);
      owner.release();
    },
  );
});

describe("a project task's message given back before its task had it", () => {
  let release: () => void = () => undefined;

  beforeEach(async () => {
    useAuthStore
      .getState()
      .setSignedIn(
        { userId: "user-1", userName: "U", email: "u@example.com" },
        { userId: "user-1", username: "U" },
        [],
      );
    useNewConversationModalStore.setState(
      useNewConversationModalStore.getInitialState(),
      true,
    );
    usePendingSandboxSendStore.getState().add(
      pendingSend({
        id: SEND_ID,
        content: WITH_BLOCK,
        projectBinding: BINDING,
        blocksAdded: true,
      }),
    );
    const owner = holdPendingSandboxSendOwnership(SEND_ID);
    expect(await owner.ready).toBe(true);
    release = owner.release;
  });

  afterEach(() => {
    release();
  });

  it("returns the typed text to the task's new-agent composer", () => {
    returnPendingSandboxSend(SEND_ID);

    expect(
      useNewConversationModalStore.getState().draftPatchesByEpicId["epic-1"]
        ?.content,
    ).toEqual(MESSAGE_CONTENT);
  });

  it("returns it to a draft as typed, in its project with what the project applied", () => {
    const returned = returnPendingSandboxSendToDraft(SEND_ID);
    if (returned.kind !== "landing-draft") throw new Error("expected a draft");

    const state = useLandingDraftStore.getState();
    expect(state.drafts.map((draft) => draft.content)).toEqual([
      MESSAGE_CONTENT,
    ]);
    expect(landingDraftProjectBinding(state, returned.draftId)).toEqual(
      BINDING,
    );
  });
});

describe("a message with context saved to Drafts from an occupied chat composer", () => {
  const filed = projectFixture({
    tasks: [
      {
        taskId: "epic-1",
        title: "Fix login",
        addedAt: 1,
        startedByMainChat: false,
      },
    ],
  });

  it.each([
    {
      sent: "with a block, its project active",
      content: WITH_BLOCK,
      project: filed,
      bound: "project-a",
    },
    {
      sent: "with the instruction block alone, its project active",
      content: withAddedBlocks(MESSAGE_CONTENT, [
        buildTaskInstructionsBlock(true),
      ]),
      project: filed,
      bound: null,
    },
    {
      sent: "with no block",
      content: MESSAGE_CONTENT,
      project: filed,
      bound: null,
    },
    {
      sent: "with a block, its project archived",
      content: WITH_BLOCK,
      project: { ...filed, archived: true },
      bound: null,
    },
  ])(
    "binds the recovery draft to the task's project only when due: $sent",
    async ({ content, project, bound }) => {
      useProjectsStore.setState({ projects: [project] });
      useComposerDraftStore
        .getState()
        .replaceDraft(CHAT_ID, OCCUPIED_DOC, null);
      const recoveryId = pendingSandboxRecoveryDraftId(SEND_ID);
      handoff.mockImplementation(() => {
        useLandingDraftStore.getState().createDraftWithId(recoveryId, null);
        const outcome: PromptHandoffOutcome = {
          draftId: recoveryId,
          readsSettled: Promise.resolve(),
        };
        return Promise.resolve(outcome);
      });
      useAuthStore
        .getState()
        .setSignedIn(
          { userId: "user-1", userName: "U", email: "u@example.com" },
          { userId: "user-1", username: "U" },
          [],
        );
      usePendingSandboxSendStore.getState().add(
        pendingSend({
          id: SEND_ID,
          content,
          request: { kind: "message", chatId: CHAT_ID },
        }),
      );
      const owner = holdPendingSandboxSendOwnership(SEND_ID);
      expect(await owner.ready).toBe(true);

      await returnPendingSandboxMessage(SEND_ID, false, true);

      const binding = landingDraftProjectBinding(
        useLandingDraftStore.getState(),
        recoveryId,
      );
      expect(binding?.projectId ?? null).toBe(bound);
      expect(binding?.includeContext ?? null).toBe(
        bound === null ? null : true,
      );
      owner.release();
    },
  );
});

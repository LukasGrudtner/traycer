import "./chat-tile-queue-edit-stubs";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { setCourierDetailedView } from "@/stores/courier/courier-detailed-view-store";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ChatSubscribeClientFrame } from "@traycer/protocol/host/agent/gui/subscribe";
import { HostRpcError } from "@traycer-clients/shared/host-transport/host-messenger";
import { pendingSend } from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import { usePendingSandboxSendStore } from "@/stores/sandboxes/pending-sandbox-send-store";
import {
  submitCapture,
  createChatCapture,
  tileSlashLookups,
} from "./chat-tile-queue-edit-captures";
import {
  CHAT_ARTIFACT,
  EPIC_ID,
  QUEUED_CONTENT,
  QUEUED_SETTINGS,
  SIDE_CHAT_CONTENT,
  queuedPromptItem,
  editingPillQueueItemId,
  chatHarness,
  PROJECT_PATH,
  WORKTREE_A,
  LOCAL_PICK,
  hostState,
  resetQueueEditTileTest,
  chatIsClassic,
  renderPausedRowInBotChat,
  LOCAL_FOLDER,
  cleanUpQueueEditTileTest,
  emitChatSnapshot,
  renderChatTile,
  waitForChatTileLoaded,
} from "./chat-tile-queue-edit-harness";
import {
  negotiateCreateChat,
  projectTileChatAs,
} from "./chat-tile-side-chat-support";
import { NO_FILES } from "@/lib/composer/message-files";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import type { ChatQueuedPromptItem } from "@traycer/protocol/host/agent/gui/subscribe";
import type { Message } from "@traycer/protocol/persistence/epic/schemas";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import type { JsonContent } from "@traycer/protocol/common/registry";
import { organizationViewSource } from "@/__tests__/organization-view-source";
import type { OrganizationContextValue } from "@/hooks/organization/organization-context";
import {
  splitAddedBlocks,
  withAddedBlocks,
  withMainChatRoleBlock,
  withoutAddedBlocks,
} from "@/lib/composer/added-blocks";
import { oldProjectContextBlock } from "@/lib/projects/__tests__/project-context-fixtures";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildMainChatRoleBlock } from "@/lib/projects/main-chat-role";
import type { Project } from "@/lib/projects/project-model";
import { __getChatSessionRegistryForTests } from "@/lib/registries/chat-session-registry";
import { chatDraftKey } from "@/lib/drafts/chat-draft-address";
import { useComposerDraftStore } from "@/stores/composer/composer-draft-store";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const FIRST_TRANSCRIPT: ReadonlyArray<Message> = [
  {
    role: "user",
    messageId: "message-1",
    sender: { type: "user", userId: "owner-1" },
    message: {
      kind: "user",
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Host chat content" }],
          },
        ],
      },
      browserAnnotations: [],
    },
    timestamp: 1,
    sessionAnchor: null,
  },
];

function unrelatedCreateChatError(): HostRpcError {
  return new HostRpcError({
    code: "RPC_ERROR",
    message: "host unreachable",
    requestId: "req-side-chat-cancel",
    method: "epic.createChat",
    fatalDetails: null,
  });
}

beforeEach(() => {
  resetQueueEditTileTest();
  // A queued message is a row of the queue panel, with Edit, in a chat that is
  // not a bot's or a thread's; a bot's chat draws it as a sent message.
  chatIsClassic(true);
});
afterEach(cleanUpQueueEditTileTest);

/**
 * The real ChatTile edit arm:
 * mount ChatTile → open queue-row edit → drive the actual submitMessage path
 * (queueEdit + queueSteerNow for after_safe_point vs queueEdit +
 * queueSettingsUpdate for auto). Captures the tile's onSubmitMessage so
 * deliveryPolicy can be driven without TipTap DOM key events under jsdom.
 * A change to chat-tile.tsx's edit branch fails these assertions.
 */
describe("chat-tile queue edit save-and-steer routing (decision 14)", () => {
  it("routes after_safe_point edit submit to queueEdit + queueSteerNow via real ChatTile submitMessage", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", [
      {
        kind: "prompt",
        queueItemId: "queue-steer-edit",
        messageId: "message-queue-steer-edit",
        message: {
          kind: "user",
          content: QUEUED_CONTENT,
          browserAnnotations: [],
        },
        sender: { type: "user", userId: "owner-1" },
        settings: QUEUED_SETTINGS,
        accountContext: { type: "PERSONAL" as const },
        sentFromHostId: null,
        delivery: "next_turn",
        status: "pending",
        targetTurnId: null,
        steerRequest: null,
        fallbackReason: null,
        createdAt: 2,
        updatedAt: 2,
      },
    ]);

    renderChatTile();
    await waitForChatTileLoaded();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit queued message" }),
    );
    await waitFor(() => {
      expect(submitCapture.onSubmitMessage).not.toBeNull();
    });

    const onSubmitMessage = submitCapture.onSubmitMessage;
    if (onSubmitMessage === null) {
      throw new Error("expected ChatTile to wire onSubmitMessage");
    }

    act(() => {
      const accepted = onSubmitMessage({
        content: QUEUED_CONTENT,
        files: NO_FILES,
        contentText: "edited queue item",
        attachments: [],
        settings: QUEUED_SETTINGS,
        deliveryPolicy: "after_safe_point",
        restore: { content: QUEUED_CONTENT, browserAnnotations: [] },
        restartConfirmed: false,
      });
      expect(accepted).toBe(true);
    });

    expect(chatHarness.sent.map((frame) => frame.kind)).toEqual([
      "queueEdit",
      "queueSteerNow",
    ]);
    expect(chatHarness.sent[0]).toMatchObject({
      kind: "queueEdit",
      queueItemId: "queue-steer-edit",
      content: QUEUED_CONTENT,
    });
    const steerFrame = chatHarness.sent.find(
      (
        frame,
      ): frame is Extract<
        ChatSubscribeClientFrame,
        { readonly kind: "queueSteerNow" }
      > => frame.kind === "queueSteerNow",
    );
    if (steerFrame === undefined) {
      throw new Error("Expected queueSteerNow frame");
    }
    expect(steerFrame.queueItemId).toBe("queue-steer-edit");
    expect(steerFrame.newSettings).toMatchObject({
      harnessId: "claude",
      model: "claude-sonnet",
    });
  });

  it("leaves a queue-edit steer unconfirmed when the composer did not ask, settings changed or not", async () => {
    // A harness that cannot steer mid-turn skips the composer's settings
    // dialog, so a changed model reaches here unconfirmed: the steer must go
    // out unconfirmed for the host to refuse it and the queue's dialog to ask.
    chatHarness.teardown();
    chatHarness.install("owner", [
      queuedPromptItem("queue-steer-unasked", QUEUED_CONTENT),
    ]);

    renderChatTile();
    await waitForChatTileLoaded();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit queued message" }),
    );
    await waitFor(() => {
      expect(submitCapture.onSubmitMessage).not.toBeNull();
    });
    const onSubmitMessage = submitCapture.onSubmitMessage;
    if (onSubmitMessage === null) {
      throw new Error("expected ChatTile to wire onSubmitMessage");
    }

    act(() => {
      const accepted = onSubmitMessage({
        content: QUEUED_CONTENT,
        files: NO_FILES,
        contentText: "edited queue item",
        attachments: [],
        settings: { ...QUEUED_SETTINGS, model: "claude-opus" },
        deliveryPolicy: "after_safe_point",
        restore: { content: QUEUED_CONTENT, browserAnnotations: [] },
        restartConfirmed: false,
      });
      expect(accepted).toBe(true);
    });

    expect(
      chatHarness.sent.find((frame) => frame.kind === "queueSteerNow"),
    ).toMatchObject({
      queueItemId: "queue-steer-unasked",
      newSettings: { model: "claude-opus" },
      restartConfirmed: false,
    });
  });

  it("routes auto edit submit to queueEdit + queueSettingsUpdate via real ChatTile submitMessage", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", [
      {
        kind: "prompt",
        queueItemId: "queue-edit",
        messageId: "message-queue-edit",
        message: {
          kind: "user",
          content: QUEUED_CONTENT,
          browserAnnotations: [],
        },
        sender: { type: "user", userId: "owner-1" },
        settings: QUEUED_SETTINGS,
        accountContext: { type: "PERSONAL" as const },
        sentFromHostId: null,
        delivery: "next_turn",
        status: "pending",
        targetTurnId: null,
        steerRequest: null,
        fallbackReason: null,
        createdAt: 2,
        updatedAt: 2,
      },
    ]);

    renderChatTile();
    await waitForChatTileLoaded();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit queued message" }),
    );
    await waitFor(() => {
      expect(submitCapture.onSubmitMessage).not.toBeNull();
    });

    const onSubmitMessage = submitCapture.onSubmitMessage;
    if (onSubmitMessage === null) {
      throw new Error("expected ChatTile to wire onSubmitMessage");
    }

    act(() => {
      const accepted = onSubmitMessage({
        content: QUEUED_CONTENT,
        files: NO_FILES,
        contentText: "edited queue item",
        attachments: [],
        settings: QUEUED_SETTINGS,
        deliveryPolicy: "auto",
        restore: { content: QUEUED_CONTENT, browserAnnotations: [] },
        restartConfirmed: false,
      });
      expect(accepted).toBe(true);
    });

    expect(chatHarness.sent.map((frame) => frame.kind)).toEqual([
      "queueEdit",
      "queueSettingsUpdate",
    ]);
    expect(
      chatHarness.sent.some((frame) => frame.kind === "queueSteerNow"),
    ).toBe(false);
  });
});

describe("chat-tile queue edit in a bot's Detailed view", () => {
  it("saves a parked row's edit as a queueEdit alone, with no steer and no restart dialog", async () => {
    await renderPausedRowInBotChat(LOCAL_FOLDER, null, []);
    expect(
      screen
        .queryByRole("button", { name: "Steer queued message now" })
        ?.hasAttribute("disabled") ?? true,
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Edit queued message" }),
    );
    await waitFor(() => {
      expect(submitCapture.onSubmitMessage).not.toBeNull();
    });
    const onSubmitMessage = submitCapture.onSubmitMessage;
    if (onSubmitMessage === null) {
      throw new Error("expected ChatTile to wire onSubmitMessage");
    }

    act(() => {
      const accepted = onSubmitMessage({
        content: QUEUED_CONTENT,
        files: NO_FILES,
        contentText: "edited queue item",
        attachments: [],
        settings: QUEUED_SETTINGS,
        deliveryPolicy: "auto",
        restore: { content: QUEUED_CONTENT, browserAnnotations: [] },
        restartConfirmed: false,
      });
      expect(accepted).toBe(true);
    });

    const kinds = chatHarness.sent.map((frame) => frame.kind);
    expect(kinds).toContain("queueEdit");
    expect(kinds).not.toContain("queueSteerNow");
    expect(screen.queryByTestId("steer-conflict-dialog")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/**
 * `startSideChatFromComposer` (chat-tile.tsx): `/btw` from a queue-row edit
 * must release the edit it started - the "Editing" pill clears SYNCHRONOUSLY
 * on accept (the composer keeps the question until the side chat is made),
 * and the queue item captured at that moment is cancelled only once the
 * create actually SUCCEEDS. Cancellation reads the value captured at accept time,
 * never a live read of `editingQueueItemId` in the success callback, so a
 * delayed success can never clobber a NEW edit started while the create was
 * still pending.
 */
describe("chat-tile queue-edit /btw side chat cancellation (decision 14 refinement)", () => {
  it("clears the edit pill synchronously on accept and cancels the captured queue item only once the side chat create succeeds", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", [
      queuedPromptItem("queue-edit-target", QUEUED_CONTENT),
    ]);

    renderChatTile();
    await waitForChatTileLoaded();
    negotiateCreateChat(6);
    projectTileChatAs("bot");

    fireEvent.click(
      screen.getByRole("button", { name: "Edit queued message" }),
    );
    await waitFor(() => {
      expect(editingPillQueueItemId()).toBe("queue-edit-target");
    });

    await waitFor(() => {
      expect(submitCapture.onSideChat).not.toBeNull();
    });
    const onSideChat = submitCapture.onSideChat;
    if (onSideChat === null) {
      throw new Error("expected ChatTile to wire onSideChat");
    }

    act(() => {
      const accepted = onSideChat({
        command: "side",
        content: SIDE_CHAT_CONTENT,
        files: NO_FILES,
        settings: QUEUED_SETTINGS,
      });
      // Accepted: a promise of the create, which the composer waits on.
      expect(accepted).not.toBe(false);
    });

    // Cleared synchronously on accept - before the create has resolved at all.
    expect(screen.queryByTestId("queue-edit-draft-pill")).toBeNull();
    expect(createChatCapture.calls).toHaveLength(1);
    expect(chatHarness.sent.some((frame) => frame.kind === "queueCancel")).toBe(
      false,
    );

    await act(async () => {
      const { reply } = createChatCapture.calls[0];
      reply.resolve({
        chatId: "side-chat-1",
        initialTurnStarted: false,
      });
      await reply.promise;
    });

    expect(chatHarness.sent).toContainEqual(
      expect.objectContaining({
        kind: "queueCancel",
        queueItemId: "queue-edit-target",
      }),
    );
  });

  it("does not cancel any queue item for an ordinary (non-edit) side chat", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", [
      queuedPromptItem("queue-untouched", QUEUED_CONTENT),
    ]);

    renderChatTile();
    await waitForChatTileLoaded();
    negotiateCreateChat(6);
    projectTileChatAs("bot");

    await waitFor(() => {
      expect(submitCapture.onSideChat).not.toBeNull();
    });
    const onSideChat = submitCapture.onSideChat;
    if (onSideChat === null) {
      throw new Error("expected ChatTile to wire onSideChat");
    }

    act(() => {
      const accepted = onSideChat({
        command: "side",
        content: SIDE_CHAT_CONTENT,
        files: NO_FILES,
        settings: QUEUED_SETTINGS,
      });
      // Accepted: a promise of the create, which the composer waits on.
      expect(accepted).not.toBe(false);
    });

    expect(createChatCapture.calls).toHaveLength(1);

    await act(async () => {
      const { reply } = createChatCapture.calls[0];
      reply.resolve({
        chatId: "side-chat-2",
        initialTurnStarted: false,
      });
      await reply.promise;
    });

    expect(chatHarness.sent.some((frame) => frame.kind === "queueCancel")).toBe(
      false,
    );
  });

  it("retains the queued item (no cancellation) when the side chat create fails", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", [
      queuedPromptItem("queue-retained", QUEUED_CONTENT),
    ]);

    renderChatTile();
    await waitForChatTileLoaded();
    negotiateCreateChat(6);
    projectTileChatAs("bot");

    fireEvent.click(
      screen.getByRole("button", { name: "Edit queued message" }),
    );
    await waitFor(() => {
      expect(editingPillQueueItemId()).toBe("queue-retained");
    });

    await waitFor(() => {
      expect(submitCapture.onSideChat).not.toBeNull();
    });
    const onSideChat = submitCapture.onSideChat;
    if (onSideChat === null) {
      throw new Error("expected ChatTile to wire onSideChat");
    }

    act(() => {
      const accepted = onSideChat({
        command: "side",
        content: SIDE_CHAT_CONTENT,
        files: NO_FILES,
        settings: QUEUED_SETTINGS,
      });
      // Accepted: a promise of the create, which the composer waits on.
      expect(accepted).not.toBe(false);
    });

    // The pill still clears on accept, regardless of the eventual outcome -
    // the composer's own draft clears immediately too, independent of the
    // create's result.
    expect(screen.queryByTestId("queue-edit-draft-pill")).toBeNull();

    expect(createChatCapture.calls).toHaveLength(1);
    await act(async () => {
      const { reply } = createChatCapture.calls[0];
      reply.reject(unrelatedCreateChatError());
      await reply.promise.catch(() => undefined);
    });

    expect(chatHarness.sent.some((frame) => frame.kind === "queueCancel")).toBe(
      false,
    );
    // The queued item itself is untouched by the failed side chat.
    expect(
      screen.getByRole("button", { name: "Edit queued message" }),
    ).not.toBeNull();
  });

  it("does not let a stale side-chat success touch a NEW edit started while the create was pending", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", [
      queuedPromptItem("queue-a", QUEUED_CONTENT),
      queuedPromptItem("queue-b", QUEUED_CONTENT),
    ]);

    renderChatTile();
    await waitForChatTileLoaded();
    negotiateCreateChat(6);
    projectTileChatAs("bot");

    const editButtons = (): HTMLElement[] =>
      screen.getAllByRole("button", { name: "Edit queued message" });

    fireEvent.click(editButtons()[0]);
    await waitFor(() => {
      expect(editingPillQueueItemId()).toBe("queue-a");
    });

    await waitFor(() => {
      expect(submitCapture.onSideChat).not.toBeNull();
    });
    const onSideChatForA = submitCapture.onSideChat;
    if (onSideChatForA === null) {
      throw new Error("expected ChatTile to wire onSideChat");
    }

    act(() => {
      const accepted = onSideChatForA({
        command: "side",
        content: SIDE_CHAT_CONTENT,
        files: NO_FILES,
        settings: QUEUED_SETTINGS,
      });
      // Accepted: a promise of the create, which the composer waits on.
      expect(accepted).not.toBe(false);
    });

    expect(screen.queryByTestId("queue-edit-draft-pill")).toBeNull();
    expect(createChatCapture.calls).toHaveLength(1);

    // Start a NEW edit on a DIFFERENT queued item while A's create is still
    // pending - this is the exact overlap the refinement guards against.
    fireEvent.click(editButtons()[1]);
    await waitFor(() => {
      expect(editingPillQueueItemId()).toBe("queue-b");
    });

    await act(async () => {
      const { reply } = createChatCapture.calls[0];
      reply.resolve({
        chatId: "side-chat-a",
        initialTurnStarted: false,
      });
      await reply.promise;
    });

    // Only the CAPTURED item (A) is cancelled - B, the live edit, is untouched.
    const queueCancelFrames = chatHarness.sent.filter(
      (frame) => frame.kind === "queueCancel",
    );
    expect(queueCancelFrames).toHaveLength(1);
    expect(queueCancelFrames[0]).toMatchObject({
      kind: "queueCancel",
      queueItemId: "queue-a",
    });

    // B's edit pill is still showing - A's stale success must not have
    // cleared or otherwise touched the CURRENT edit target.
    expect(editingPillQueueItemId()).toBe("queue-b");
  });
});

describe("chat-tile's ready line for an agent whose first message waited for its sandbox", () => {
  afterEach(() => {
    usePendingSandboxSendStore.setState({ sends: {} });
  });

  it("shows Sandbox ready above the conversation once the message was delivered into this chat, and nothing for another chat", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", []);
    usePendingSandboxSendStore.getState().add(
      pendingSend({
        id: "send-ready",
        userId: "owner-1",
        text: "fix the login bug",
        delivery: {
          chatId: CHAT_ARTIFACT.id,
          hostId: "sbx-host",
          sandboxId: "sbx-1",
          readySeconds: 24,
        },
      }),
    );
    renderChatTile();
    await waitFor(() => {
      expect(
        document.querySelector('[data-testid^="chat-tile-pre-content-"]'),
      ).toBeNull();
    });

    const line = await screen.findByTestId("sandbox-ready-line");
    expect(line.textContent).toContain("Sandbox ready");
    expect(line.textContent).toContain("24 s");
  });

  it("shows no ready line for a chat no waiting message was delivered into", async () => {
    chatHarness.teardown();
    chatHarness.install("owner", []);
    usePendingSandboxSendStore.getState().add(
      pendingSend({
        id: "send-other",
        userId: "owner-1",
        delivery: {
          chatId: "some-other-chat",
          hostId: "sbx-host",
          sandboxId: "sbx-1",
          readySeconds: 24,
        },
      }),
    );
    renderChatTile();
    await waitFor(() => {
      expect(
        document.querySelector('[data-testid^="chat-tile-pre-content-"]'),
      ).toBeNull();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByTestId("sandbox-ready-line")).toBeNull();
  });
});

describe("chat-tile composer folders while a queued message is edited", () => {
  /**
   * The chat runs in a worktree; the queued message asked for Local. Resolves
   * to how many slash-command lookups the tile had made when the edit began.
   */
  async function renderEditingLocalMessage(): Promise<number> {
    hostState.boundFolder = { mode: "worktree", worktreePath: WORKTREE_A };
    chatHarness.teardown();
    chatHarness.install("owner", [
      {
        ...queuedPromptItem("queue-edit-target", QUEUED_CONTENT),
        worktreeIntent: LOCAL_PICK,
      },
    ]);
    renderChatTile();
    await waitForChatTileLoaded();
    await waitFor(() => {
      expect(submitCapture.mentionRoots).toEqual([WORKTREE_A]);
    });
    expect(submitCapture.runWorkingDirectory).toBe(WORKTREE_A);
    const lookupsBeforeEdit = tileSlashLookups.length;
    fireEvent.click(
      screen.getByRole("button", { name: "Edit queued message" }),
    );
    await waitFor(() => {
      expect(editingPillQueueItemId()).toBe("queue-edit-target");
    });
    return lookupsBeforeEdit;
  }

  /** Every lookup the tile made after `count`, each kept as its own record. */
  function lookupsSince(count: number): ReadonlyArray<ReadonlyArray<string>> {
    return tileSlashLookups
      .slice(count)
      .map((lookup) => lookup.workingDirectories);
  }

  it("points the composer's discovery at the edited message's folders, not the chat's worktree", async () => {
    await renderEditingLocalMessage();

    await waitFor(() => {
      expect(submitCapture.mentionRoots).toEqual([PROJECT_PATH]);
    });
    expect(submitCapture.runWorkingDirectory).toBe(PROJECT_PATH);
  });

  it("looks up the tile's own slash commands for its chat, whose agent may have skills of its own", async () => {
    await renderEditingLocalMessage();

    expect(tileSlashLookups.at(-1)?.agentSkills).toEqual({
      epicId: EPIC_ID,
      chat: { kind: "existing", chatId: CHAT_ARTIFACT.id },
    });
  });

  it("keeps the tile's own send paths looking up slash commands in the chat's next-send folders", async () => {
    const lookupsBeforeEdit = await renderEditingLocalMessage();

    const lookups = lookupsSince(lookupsBeforeEdit);
    expect(lookups.length).toBeGreaterThan(0);
    for (const directories of lookups) {
      expect(directories).toEqual([WORKTREE_A]);
    }
  });

  it("keeps the inline edit of a sent message looking up slash commands in the chat's next-send folders", async () => {
    // A sent message can be edited only while no turn runs.
    hostState.turnRunning = false;
    // The Detailed view's touch menu is what this test drives.
    setCourierDetailedView(CHAT_ARTIFACT.id, true);
    onTestFinished(() => setCourierDetailedView(CHAT_ARTIFACT.id, false));
    await renderEditingLocalMessage();
    const lookupsBeforeInlineEdit = tileSlashLookups.length;

    // Radix's DropdownMenuTrigger opens on pointerdown, not the click event.
    const row = document.querySelector<HTMLElement>(
      '[data-message-id="message-1"]',
    );
    if (row === null) throw new Error("Expected the row of message-1");
    fireEvent.pointerDown(
      within(row).getByRole("button", { name: "Message actions" }),
      { button: 0 },
    );
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Edit" }), {
      key: "Enter",
    });
    await waitFor(() => {
      expect(screen.getAllByRole("textbox")).toHaveLength(2);
    });

    const lookups = lookupsSince(lookupsBeforeInlineEdit);
    expect(lookups.length).toBeGreaterThan(0);
    for (const directories of lookups) {
      expect(directories).toEqual([WORKTREE_A]);
    }
  });

  it("starts a /btw side chat from the edit in the edited message's folders", async () => {
    await renderEditingLocalMessage();
    negotiateCreateChat(6);
    projectTileChatAs("bot");
    const onSideChat = submitCapture.onSideChat;
    if (onSideChat === null) {
      throw new Error("expected ChatTile to wire onSideChat");
    }

    act(() => {
      // The promise of the create, which this case leaves out.
      void onSideChat({
        command: "side",
        content: SIDE_CHAT_CONTENT,
        files: NO_FILES,
        settings: QUEUED_SETTINGS,
      });
    });

    expect(createChatCapture.calls).toHaveLength(1);
    expect(createChatCapture.calls[0].request.worktreeIntent?.entries).toEqual([
      expect.objectContaining({ kind: "local", workspacePath: PROJECT_PATH }),
    ]);
  });
});

/**
 * A project's main chat: what a send from the real tile puts on the wire. The
 * role is read back off the sent frame, never off the hook.
 */
describe("chat-tile sends a project's main chat its role", () => {
  afterEach(() => {
    useProjectsStore.setState({ projects: [] });
  });

  const PROJECT = projectFixture({
    name: "Release",
    folders: [
      { hostId: "host-test", workspacePath: "/a", name: "app", repo: null },
      { hostId: "host-two", workspacePath: "/b", name: "app", repo: null },
      { hostId: "host-two", workspacePath: "/c", name: "site", repo: null },
    ],
    tasks: [
      {
        taskId: EPIC_ID,
        title: "Main chat",
        addedAt: 1,
        startedByMainChat: false,
      },
    ],
    mainChat: {
      taskId: EPIC_ID,
      chatId: CHAT_ARTIFACT.id,
      hostId: "host-test",
      startedAt: 1,
    },
  });

  function makeMain(project: Project): void {
    useProjectsStore.setState({ projects: [project] });
  }

  function typed(text: string): JsonContent {
    return {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    };
  }

  async function openTile(): Promise<void> {
    renderChatTile();
    await waitFor(() => {
      expect(
        document.querySelector('[data-testid^="chat-tile-pre-content-"]'),
      ).toBeNull();
    });
    await waitFor(() => {
      expect(submitCapture.onSubmitMessage).not.toBeNull();
    });
  }

  function send(content: JsonContent): void {
    const onSubmitMessage = submitCapture.onSubmitMessage;
    if (onSubmitMessage === null) throw new Error("expected onSubmitMessage");
    act(() => {
      const accepted = onSubmitMessage({
        content,
        contentText: "typed",
        files: NO_FILES,
        attachments: [],
        settings: QUEUED_SETTINGS,
        deliveryPolicy: "auto",
        restore: { content, browserAnnotations: [] },
        restartConfirmed: false,
      });
      expect(accepted).toBe(true);
    });
  }

  function sentFrames(): Extract<
    ChatSubscribeClientFrame,
    { readonly kind: "send" }
  >[] {
    return chatHarness.sent.filter(
      (
        frame,
      ): frame is Extract<
        ChatSubscribeClientFrame,
        { readonly kind: "send" }
      > => frame.kind === "send",
    );
  }

  function roles(content: JsonContent): ReadonlyArray<string> {
    return splitAddedBlocks(content)
      .blocks.filter((block) => block.kind === "main-chat-role")
      .map((block) => block.text);
  }

  /** Whether each send so far carried the role. */
  function carried(): ReadonlyArray<number> {
    return sentFrames().map((frame) => roles(frame.content).length);
  }

  /** The host puts the last send into the transcript. */
  function acceptLastSend(): void {
    const frame = sentFrames().at(-1);
    if (frame === undefined) throw new Error("expected a send");
    act(() => {
      chatHarness.callbacks().onMessageAccepted({
        kind: "messageAccepted",
        hasBinaryPayload: false,
        epicId: EPIC_ID,
        chatId: CHAT_ARTIFACT.id,
        message: {
          role: "user",
          messageId: frame.messageId,
          sender: { type: "user", userId: "owner-1" },
          message: {
            kind: "user",
            content: frame.content,
            browserAnnotations: [],
          },
          timestamp: 2,
          sessionAnchor: null,
        },
      });
    });
  }

  function roleMessage(): Message {
    const frame = sentFrames().at(0);
    if (frame === undefined) throw new Error("expected a send");
    return {
      role: "user",
      messageId: frame.messageId,
      sender: { type: "user", userId: "owner-1" },
      message: {
        kind: "user",
        content: frame.content,
        browserAnnotations: [],
      },
      timestamp: 2,
      sessionAnchor: null,
    };
  }

  function compactionTurn(
    status: "completed" | "errored",
    notApplied: boolean,
  ): Message {
    return {
      role: "assistant",
      messageId: "turn-compacted",
      sender: {
        type: "agent",
        harnessId: "claude",
        agentId: CHAT_ARTIFACT.id,
        displayName: null,
        reply: { expectsReply: false },
        inReplyTo: null,
      },
      blocks: [
        {
          blockId: "compaction-1",
          type: "compaction",
          status,
          timestamp: 3,
          trigger: "auto",
          preTokens: null,
          postTokens: null,
          durationMs: null,
          summary: null,
          error: status === "errored" ? "compaction failed" : null,
          notApplied,
        },
      ],
      startedAt: 3,
      timestamp: 3,
      turnId: "turn-compacted",
      usage: null,
      reasoningEffort: null,
      serviceTier: null,
      envCredentialVar: null,
      imageResolutions: [],
    };
  }

  it("sends it with the first message and not with the next", async () => {
    makeMain(PROJECT);
    await openTile();

    send(typed("plan the release"));
    acceptLastSend();
    send(typed("and the notes"));

    expect(carried()).toEqual([1, 0]);
    expect(sentFrames().map((f) => withoutAddedBlocks(f.content))).toEqual([
      typed("plan the release"),
      typed("and the notes"),
    ]);
  });

  it("does not send it twice while the first message is still pending", async () => {
    makeMain(PROJECT);
    await openTile();

    send(typed("one"));
    send(typed("two"));

    expect(carried()).toEqual([1, 0]);
  });

  it("does not add it while a queued prompt carries it", async () => {
    makeMain(PROJECT);
    await openTile();
    send(typed("one"));
    const content = sentFrames()[0].content;
    chatHarness.teardown();
    cleanup();
    chatHarness.install("owner", [queuedPromptItem("queued-role", content)]);
    await openTile();
    await screen.findByTestId("queued-message-rows");

    send(typed("two"));

    expect(carried()).toEqual([0]);
  });

  it("sends it with a follow-up moved to the composer and resent before the cancel is answered", async () => {
    // A follow-up for the running turn is cancelled, not edited in place.
    await editQueued("same_turn");
    expect(chatHarness.sent.map((frame) => frame.kind)).toEqual([
      "queueCancel",
    ]);

    send(typed("plan it"));

    expect(carried()).toEqual([1]);
  });

  it.each([
    {
      when: "completed",
      status: "completed" as const,
      notApplied: false,
      again: 1,
    },
    { when: "failed", status: "errored" as const, notApplied: false, again: 0 },
    {
      when: "was not applied",
      status: "completed" as const,
      notApplied: true,
      again: 0,
    },
  ])(
    "after a compaction in the transcript that $when, sends it $again more time(s)",
    async ({ status, notApplied, again }) => {
      makeMain(PROJECT);
      await openTile();
      send(typed("one"));
      const first = roleMessage();
      hostState.transcript = [
        ...FIRST_TRANSCRIPT,
        first,
        compactionTurn(status, notApplied),
      ];
      act(() => {
        emitChatSnapshot(chatHarness.callbacks(), "owner", []);
      });

      send(typed("two"));

      expect(carried()).toEqual([1, again]);
    },
  );

  it("sends it again after a compaction completes in the running turn", async () => {
    makeMain(PROJECT);
    await openTile();
    send(typed("one"));
    acceptLastSend();
    act(() => {
      chatHarness.callbacks().onBlockDelta({
        kind: "blockDelta",
        hasBinaryPayload: false,
        epicId: EPIC_ID,
        chatId: CHAT_ARTIFACT.id,
        event: {
          type: "compaction.completed",
          blockId: "compaction-live",
          timestamp: 4,
        },
      });
    });
    // Deltas are folded on the next flush.
    await waitFor(() => {
      expect(
        __getChatSessionRegistryForTests()
          .peek(EPIC_ID, CHAT_ARTIFACT.id, CHAT_ARTIFACT.hostId)
          ?.store.getState()
          .liveAssistantMessage?.blocks.map((block) => block.type),
      ).toEqual(["compaction"]);
    });

    send(typed("two"));

    expect(carried()).toEqual([1, 1]);
  });

  it("sends it again when the host refused the message that carried it", async () => {
    makeMain(PROJECT);
    await openTile();
    send(typed("plan the release"));
    const refused = sentFrames()[0];
    act(() => {
      chatHarness.callbacks().onActionAck({
        kind: "actionAck",
        hasBinaryPayload: false,
        epicId: EPIC_ID,
        chatId: CHAT_ARTIFACT.id,
        clientActionId: refused.clientActionId,
        action: "send",
        status: "rejected",
        reason: "no",
        code: null,
        backgroundStopTaskIds: [],
        token: null,
      });
    });
    // What the composer got back is what was typed, without the role.
    await waitFor(() => {
      const drafts = JSON.stringify(useComposerDraftStore.getState().drafts);
      expect(drafts).toContain("plan the release");
      expect(drafts).not.toContain("traycer-main-chat");
    });

    send(typed("plan the release"));

    expect(carried()).toEqual([1, 1]);
  });

  function organization(
    ready: boolean,
    catalog: LabelDefinition[],
  ): OrganizationContextValue {
    return {
      client: new HostClient<HostRpcRegistry>({
        registry: hostRpcRegistry,
        invalidator: { invalidateHostScope: () => undefined },
        messenger: new MockHostMessenger<HostRpcRegistry>({
          registry: hostRpcRegistry,
          requestId: () => "request-organization",
          handlers: {},
        }),
      }),
      supported: true,
      hostSupport: true,
      userId: "owner-1",
      createsTeamLabels: true,
      ...organizationViewSource({
        catalog,
        groups: { version: "0", groups: [], memberships: [] },
        appearances: [],
        taskLabels: {},
        ready,
        authenticationRequired: false,
        pending: [],
        failures: [],
      }),
      register: () => () => undefined,
      command: () => Promise.resolve("command-1"),
      refresh: () => Promise.resolve(undefined),
      openDialog: () => undefined,
    };
  }

  const NOT_KNOWN =
    "The person's labels are not known yet. Use a label only when the person names it.";

  it.each([
    { labels: "there is no view of them", view: () => null, line: NOT_KNOWN },
    {
      labels: "they are still loading",
      view: () => organization(false, []),
      line: NOT_KNOWN,
    },
    {
      labels: "they are loaded and there are none",
      view: () => organization(true, []),
      line: "The person has no labels yet. Leave out the labels line.",
    },
  ])("says so of the labels when $labels", async ({ view, line }) => {
    hostState.organization = view();
    makeMain(PROJECT);
    await openTile();

    send(typed("plan"));

    expect(roles(sentFrames()[0].content)[0]).toContain(line);
  });

  it("builds it from the project's current name, the person's own labels and folder names", async () => {
    const label = (
      name: string,
      ownerId: string,
      kind: "custom" | "system",
    ): LabelDefinition => ({
      ownerId,
      labelId: `label-${name}-${ownerId}`,
      kind,
      systemKey: null,
      name,
      color: "#8ab4f8",
      version: "0",
    });
    hostState.organization = organization(true, [
      label("bug", "owner-1", "custom"),
      label("Done", "owner-1", "custom"),
      label("theirs", "someone-else", "custom"),
      label("builtin", "owner-1", "system"),
    ]);
    makeMain(PROJECT);
    await openTile();
    // Renamed after the tile was up: the send reads the project as it is.
    makeMain({ ...PROJECT, name: "Release 2" });

    send(typed("plan"));

    const [role] = roles(sentFrames()[0].content);
    expect(role).toContain('the project "Release 2".');
    expect(role).toContain(
      `only for the agent with the id ${CHAT_ARTIFACT.id}.`,
    );
    expect(role).toContain("The person's labels: bug. Use only these names.");
    expect(role).toContain("This project's folders: app, site.");
  });

  it.each([
    { which: "no project's main chat", mainChat: null },
    {
      which: "another chat of the main chat's task",
      mainChat: {
        taskId: EPIC_ID,
        chatId: "chat-other",
        hostId: "host-test",
        startedAt: 1,
      },
    },
  ])("leaves $which as typed", async ({ mainChat }) => {
    makeMain({ ...PROJECT, mainChat });
    await openTile();

    send(typed("plan"));

    expect(sentFrames()[0].content).toEqual(typed("plan"));
  });

  it.each([
    { opens: "plain text", text: "plan", leads: true },
    { opens: "a command", text: "/review the diff", leads: false },
  ])(
    "adds it beside a project context block when the message opens with $opens",
    async ({ text, leads }) => {
      makeMain(PROJECT);
      await openTile();
      const context = oldProjectContextBlock("Project A", "Use pnpm.");
      const content = withAddedBlocks(typed(text), [context]);

      send(content);

      const sent = sentFrames()[0].content;
      expect(splitAddedBlocks(sent).blocks.map((block) => block.kind)).toEqual([
        "project-context",
        "main-chat-role",
      ]);
      expect(withoutAddedBlocks(sent)).toEqual(typed(text));
      expect(sent.content?.at(leads ? -1 : 0)).toEqual(
        typed(text).content?.[0],
      );
    },
  );

  it.each([
    { which: "the main chat", isMain: true },
    { which: "another chat", isMain: false },
  ])("awaits a generated title only outside $which", async ({ isMain }) => {
    if (isMain) makeMain(PROJECT);
    await openTile();
    hostState.transcript = [];
    act(() => {
      emitChatSnapshot(chatHarness.callbacks(), "owner", []);
    });

    send(typed("plan"));

    expect(
      CHAT_ARTIFACT.id in useEpicCanvasStore.getState().pendingChatTitles,
    ).toBe(!isMain);
  });

  /** A message the main chat sent with a project context and its role. */
  function sentWithRole(text: string): JsonContent {
    return withMainChatRoleBlock(
      withAddedBlocks(typed(text), [
        oldProjectContextBlock("Project A", "Use pnpm."),
      ]),
      buildMainChatRoleBlock({
        project: PROJECT,
        agentId: CHAT_ARTIFACT.id,
        labelNames: [],
        folderNames: [],
      }),
    );
  }

  /** What the composer holds, in its store and on screen. */
  function expectComposerToShowOnly(text: string): void {
    const draft = JSON.stringify(
      useComposerDraftStore.getState().drafts[
        chatDraftKey({ epicId: EPIC_ID, chatId: CHAT_ARTIFACT.id })
      ]?.content,
    );
    expect(draft).toContain(text);
    expect(draft).not.toContain("traycer-main-chat");
    for (const box of screen.getAllByRole("textbox")) {
      expect(box.textContent).not.toContain("Added by Traycer");
    }
  }

  async function editQueued(
    delivery: ChatQueuedPromptItem["delivery"],
  ): Promise<void> {
    makeMain(PROJECT);
    chatHarness.teardown();
    chatHarness.install("owner", [
      {
        ...queuedPromptItem("queued-role", sentWithRole("plan it")),
        delivery,
      },
    ]);
    await openTile();
    await screen.findByTestId("queued-message-rows");
    // A follow-up for the running turn has its own name for editing.
    fireEvent.click(
      screen.getByRole("button", {
        name:
          delivery === "same_turn"
            ? "Move queued message to composer"
            : "Edit queued message",
      }),
    );
  }

  it.each(["next_turn", "same_turn"] as const)(
    "never shows the role in the composer while a %s queued message is edited",
    async (delivery) => {
      await editQueued(delivery);

      await waitFor(() => {
        expectComposerToShowOnly("plan it");
      });
    },
  );

  // The edited message is what the agent gets, so it still has to tell it its
  // role: nothing else on its way does.
  it.each(["auto", "after_safe_point"] as const)(
    "keeps the role on a queued message saved with %s delivery",
    async (deliveryPolicy) => {
      await editQueued("next_turn");
      const onSubmitMessage = submitCapture.onSubmitMessage;
      if (onSubmitMessage === null) throw new Error("expected onSubmitMessage");

      act(() => {
        void onSubmitMessage({
          content: typed("plan it better"),
          contentText: "plan it better",
          files: NO_FILES,
          attachments: [],
          settings: QUEUED_SETTINGS,
          deliveryPolicy,
          restore: {
            content: typed("plan it better"),
            browserAnnotations: [],
          },
          restartConfirmed: false,
        });
      });

      const edit = chatHarness.sent.find((frame) => frame.kind === "queueEdit");
      if (edit?.kind !== "queueEdit") throw new Error("expected queueEdit");
      expect(roles(edit.content)).toHaveLength(1);
    },
  );
});

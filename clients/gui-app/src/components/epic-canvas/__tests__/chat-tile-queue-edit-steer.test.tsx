import { TestRouterProvider } from "@/__tests__/with-test-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import * as Y from "yjs";
import type { ComponentProps } from "react";
import type { JsonContent } from "@traycer/protocol/common/registry";
import type {
  ChatQueuedItem,
  ChatQueuedPromptItem,
  ChatRunSettings,
  ChatSubscribeClientFrame,
} from "@traycer/protocol/host/agent/gui/subscribe";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import {
  hostRpcRegistry,
  type HostRpcRegistry,
} from "@traycer/protocol/host/index";
import type { Project } from "@/lib/projects/project-model";
import type { Message } from "@traycer/protocol/persistence/epic/schemas";
import type { LabelDefinition } from "@traycer/protocol/host/organization/schemas";
import {
  OrganizationContext,
  type OrganizationContextValue,
} from "@/hooks/organization/organization-context";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import { buildMainChatRoleBlock } from "@/lib/projects/main-chat-role";
import {
  splitAddedBlocks,
  withAddedBlocks,
  withMainChatRoleBlock,
  withoutAddedBlocks,
} from "@/lib/composer/added-blocks";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useEpicCanvasStore } from "@/stores/epics/canvas/store";
import type { ChatStreamCallbacks } from "@traycer-clients/shared/host-transport/chat-stream-client";
import type { ChatStreamClientHandle } from "@/stores/chats/chat-session-store";
import { HostRpcError } from "@traycer-clients/shared/host-transport/host-messenger";
import type {
  ChatComposerSideChatInput,
  ChatComposerSubmitInput,
} from "@/components/chat/composer/chat-composer";
import type { CreateChatMutationInput } from "@/hooks/epic/use-epic-chat-mutations";
import { ChatTile } from "@/components/epic-canvas/renderers/chat-tile";
import { pendingSend } from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import { usePendingSandboxSendStore } from "@/stores/sandboxes/pending-sandbox-send-store";
import { TabHostProvider } from "@/components/epic-canvas/tab-host-provider";
import { RunnerHostProvider } from "@/providers/runner-host-provider";
import { MockRunnerHost } from "@traycer-clients/shared/host-client/mock/mock-runner-host";
import { useComposerDraftStore } from "@/stores/composer/composer-draft-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import { useSettingsStore } from "@/stores/settings/settings-store";
import { __getOpenEpicRegistryForTests } from "@/lib/registries/epic-session-registry";
import {
  __getChatSessionRegistryForTests,
  __setChatStreamClientFactoryForTests,
} from "@/lib/registries/chat-session-registry";
import { useAuthStore } from "@/stores/auth/auth-store";
import { installLegendListViewportMetrics } from "@/components/chat/__tests__/legend-list-test-environment";
import { TestEpicSessionWrapper } from "./test-epic-session";
import { createEpicSessionTestHarness } from "./test-epic-session-harness";
import { resetFocusedComposerControlsForTests } from "@/lib/commands/composer-controls-registry";

/**
 * Decision 14 real ChatTile edit arm:
 * mount ChatTile → open queue-row edit → drive the actual submitMessage path
 * (queueEdit + queueSteerNow for after_safe_point vs queueEdit +
 * queueSettingsUpdate for auto). Captures the tile's onSubmitMessage so
 * deliveryPolicy can be driven without TipTap DOM key events under jsdom.
 * A change to chat-tile.tsx's edit branch fails these assertions.
 */

vi.mock(
  "@/components/home/host-workspace-selector/host-workspace-selector",
  () => ({
    HostWorkspaceSelector: (props: {
      readonly surface: { readonly bindingResolved: boolean };
    }) => (
      <div
        data-testid="host-workspace-selector"
        data-binding-resolved={String(props.surface.bindingResolved)}
      />
    ),
    ActiveHostWorkspaceControls: () => null,
  }),
);

const MOCK_HOST_CLIENT = {
  request: () => new Promise(() => {}),
  getActiveHostId: () => "host-test",
  getRequestContextUserId: () => "user-test",
  onChange: () => () => undefined,
};
const MOCK_HOST_ENTRY = {
  hostId: "host-test",
  label: "Test host",
  kind: "local" as const,
  websocketUrl: "ws://127.0.0.1:1/rpc",
  streamUrl: "ws://127.0.0.1:1/stream",
};
const MOCK_HOST_DIRECTORY = {
  onChange: () => ({ dispose() {} }),
  findById: (hostId: string) =>
    hostId === MOCK_HOST_ENTRY.hostId ? MOCK_HOST_ENTRY : null,
};

// ENUMERATES deliberately - do NOT convert to an `importOriginal` spread.
// `@/lib/host` is a barrel of provider-coupled hooks, so the un-overridden
// residue is not inert: spreading leaks the real `useAuthService` into
// `EpicSessionProvider` -> `useStreamAuthRevalidator`, which throws "Host
// runtime hooks must be used inside a <HostRuntimeProvider>" from deep inside
// an unrelated component (~55 tests across these files). Enumeration fails the
// useful way instead: vitest names the missing export and the module.
vi.mock("@/lib/host", () => ({
  useHostBinding: () => null,
  useOptionalHostClient: () => MOCK_HOST_CLIENT,
  useHostDirectory: () => MOCK_HOST_DIRECTORY,
  useAuthService: () => ({
    revalidateCurrentContext: () => Promise.resolve({ kind: "valid" as const }),
  }),
  useHostClient: () => MOCK_HOST_CLIENT,
  // The SPINE, a separate export since redesign P2.1.
  useHostRuntimeClient: () => MOCK_HOST_CLIENT,
}));

vi.mock("@/hooks/host/use-tab-host-client", () => ({
  useTabHostClient: () => MOCK_HOST_CLIENT,
}));

vi.mock("@/hooks/epic/use-epic-chat-mutations", async (importActual) => ({
  ...(await importActual<
    typeof import("@/hooks/epic/use-epic-chat-mutations")
  >()),
  useEpicCreateChatForHost: () => ({
    mutate: (
      request: CreateChatMutationInput,
      callbacks: CreateChatCallbacksCapture,
    ) => {
      createChatCapture.calls.push({ request, callbacks });
    },
    isPending: false,
  }),
}));

vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => null,
}));

vi.mock("@/hooks/host/use-host-stream-client-for", async (importActual) => ({
  ...(await importActual<
    typeof import("@/hooks/host/use-host-stream-client-for")
  >()),
  useHostStreamClientFor: () => null,
  useHostStreamClientBindingFor: () => null,
}));

// Dictation reads the person's selected host through its own surface binding;
// these tiles do not exercise it.
vi.mock("@/hooks/host/use-surface-host-stream-binding", () => ({
  useSurfaceHostStreamBinding: () => null,
}));

vi.mock("@/lib/host/stream-runtime-context", () => ({
  useWsStreamClient: () => null,
  // No stream client means nothing has been negotiated yet, which is what
  // `null` says - the tile's Shells menu reads this and stays quiet.
  useStreamMethodSupport: () => null,
  useStreamMethodSchemaVersion: () => null,
}));

vi.mock("@/hooks/host/use-addressable-host-id", () => ({
  useAddressableHostId: () => "host-test",
}));

// The Epic session resolves its host through the selection authority's derived
// pointer (selection model §1), not the active-host projection above - seed the
// decider at its own name (the P1.2 convention in epic-shell-usage-entry-point).
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "host-test",
}));

const submitCapture: {
  onSubmitMessage: ((input: ChatComposerSubmitInput) => boolean) | null;
  onSideChat: ((input: ChatComposerSideChatInput) => boolean) | null;
} = {
  onSubmitMessage: null,
  onSideChat: null,
};

vi.mock("@/components/chat/composer/chat-composer", async (importActual) => {
  const actual =
    await importActual<
      typeof import("@/components/chat/composer/chat-composer")
    >();
  function ChatComposerCapture(
    props: ComponentProps<typeof actual.ChatComposer>,
  ) {
    submitCapture.onSubmitMessage = props.onSubmitMessage;
    submitCapture.onSideChat = props.onSideChat;
    return <actual.ChatComposer {...props} />;
  }
  return {
    ...actual,
    ChatComposer: ChatComposerCapture,
  };
});

/**
 * `startSideChatFromComposer` (chat-tile.tsx) bridges `startSideChat`'s
 * `createChat` seam onto `useEpicCreateChatForHost().mutate` - capturing calls
 * here, instead of a bare `vi.fn()`, is what lets the tests below drive
 * success/failure by hand and assert what happens in between (decision 14
 * refinement: the queue's edit pill clears synchronously on accept; the
 * captured queue item is cancelled only from a successful create).
 */
interface CreateChatCallbacksCapture {
  readonly onSuccess: (result: {
    chatId: string;
    initialTurnStarted?: boolean;
  }) => void;
  readonly onError: (error: HostRpcError) => void;
}
interface CreateChatCall {
  readonly request: CreateChatMutationInput;
  readonly callbacks: CreateChatCallbacksCapture;
}
const createChatCapture: { calls: CreateChatCall[] } = { calls: [] };

const EPIC_ID = "epic-queue-edit-steer";
const CHAT_ARTIFACT = {
  id: "chat-1",
  instanceId: "inst-chat-1",
  type: "chat" as const,
  name: "Chat 1",
  hostId: "host-test",
};
const QUEUED_CONTENT: JsonContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "edited queue item" }],
    },
  ],
};
const QUEUED_SETTINGS: ChatRunSettings = {
  ultracode: false,
  harnessId: "claude",
  model: "claude-sonnet",
  permissionMode: "supervised",
  reasoningEffort: "medium",
  serviceTier: null,
  agentMode: "regular",
  profileId: null,
};
const SIDE_CHAT_CONTENT: JsonContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "why is this slow?" }],
    },
  ],
};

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

function queuedPromptItem(
  queueItemId: string,
  content: JsonContent,
): ChatQueuedPromptItem {
  return {
    kind: "prompt",
    queueItemId,
    messageId: `message-${queueItemId}`,
    message: { kind: "user", content, browserAnnotations: [] },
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
  };
}

// `@testing-library/jest-dom` (`toHaveAttribute`) is not wired into this
// repo's vitest setup (see `fallback-behavior-group.test.tsx`'s AX8 note) -
// read the attribute by hand instead.
function editingPillQueueItemId(): string | null {
  return screen
    .getByTestId("queue-edit-draft-pill")
    .getAttribute("data-queue-item-id");
}

function unrelatedCreateChatError(): HostRpcError {
  return new HostRpcError({
    code: "RPC_ERROR",
    message: "host unreachable",
    requestId: "req-side-chat-cancel",
    method: "epic.createChat",
    fatalDetails: null,
  });
}

const epicHarness = createEpicSessionTestHarness(EPIC_ID);
let organizationValue: OrganizationContextValue | null = null;
const chatHarness = createChatHarness();

function seedDocWithChat(doc: Y.Doc): void {
  const epic = doc.getMap("epic");
  const chats = new Y.Map<unknown>();
  const chat = new Y.Map<unknown>();
  chat.set("id", CHAT_ARTIFACT.id);
  chat.set("title", CHAT_ARTIFACT.name);
  chat.set("parentId", null);
  chat.set("createdAt", 0);
  chat.set("updatedAt", 0);
  const messages = new Y.Array<unknown>();
  messages.push([
    {
      role: "user",
      content: "Host chat content",
      timestamp: 1,
    },
  ]);
  chat.set("messages", messages);
  chats.set(CHAT_ARTIFACT.id, chat);
  epic.set("title", "Epic Queue Edit Steer");
  epic.set("artifacts", new Y.Map<unknown>());
  epic.set("chats", chats);
}

function createChatHarness(): {
  readonly sent: ChatSubscribeClientFrame[];
  install(
    access: "owner" | "viewer",
    queueItems: ReadonlyArray<ChatQueuedItem>,
  ): void;
  callbacks(): ChatStreamCallbacks;
  teardown(): void;
} {
  const sent: ChatSubscribeClientFrame[] = [];
  let callbacks: ChatStreamCallbacks | null = null;
  return {
    sent,
    install: (access, queueItems) => {
      __setChatStreamClientFactoryForTests(
        (_epicId, _chatId, nextCallbacks) => {
          callbacks = nextCallbacks;
          setTimeout(() => {
            nextCallbacks.onConnectionStatus("open", null, null, null);
            emitChatSnapshot(
              nextCallbacks,
              access,
              queueItems,
              FIRST_TRANSCRIPT,
            );
          }, 0);
          const client: ChatStreamClientHandle = {
            sendAction: (frame) => {
              sent.push(frame);
            },
            sameTurnSteeringProtocolSupported: () => true,
            draftBlobBridgeSupported: () => true,
            requestTranscriptRange: () => undefined,
            requestResnapshot: () => undefined,
            close: () => undefined,
          };
          return client;
        },
      );
    },
    callbacks: () => {
      if (callbacks === null) throw new Error("expected chat callbacks");
      return callbacks;
    },
    teardown: () => {
      __setChatStreamClientFactoryForTests(null);
      __getChatSessionRegistryForTests().disposeAll();
      sent.length = 0;
      callbacks = null;
      submitCapture.onSubmitMessage = null;
      submitCapture.onSideChat = null;
    },
  };
}

function emitChatSnapshot(
  callbacks: ChatStreamCallbacks,
  access: "owner" | "viewer",
  queueItems: ReadonlyArray<ChatQueuedItem>,
  transcript: ReadonlyArray<Message>,
): void {
  callbacks.onSnapshot({
    kind: "snapshot",
    hasBinaryPayload: false,
    epicId: EPIC_ID,
    chatId: CHAT_ARTIFACT.id,
    snapshot: {
      chat: {
        id: CHAT_ARTIFACT.id,
        parentId: null,
        userId: "owner-1",
        hostId: "host-test",
        title: CHAT_ARTIFACT.name,
        createdAt: 0,
        updatedAt: 0,
        archivedAt: null,
        pinnedUserProviderHandle: null,
        lastDeliveredRolesDigest: null,
        isTitleEditedByUser: false,
        settings: QUEUED_SETTINGS,
        activeSessionChain: null,
        claudePendingWakes: [],
        messages: [...transcript],
        events: [],
      },
      access: {
        role: access,
        ownerUserId: "owner-1",
        canAct: access === "owner",
      },
      queue: { status: "idle", items: [...queueItems] },
      runStatus: "running",
      activeTurn: {
        agentMode: "regular",
        sameTurnSteeringSupported: true,
        turnId: "turn-1",
        status: "running",
        harnessId: QUEUED_SETTINGS.harnessId,
        model: QUEUED_SETTINGS.model,
        profileId: null,
        userMessageId: "message-active",
        startedAt: 1,
        updatedAt: 1,
        reasoningEffort: QUEUED_SETTINGS.reasoningEffort,
        serviceTier: QUEUED_SETTINGS.serviceTier,
      },
      pendingApprovals: [],
      pendingInterviews: [],
      worktreeBinding: {
        entries: [
          {
            workspacePath: "/Users/test/project",
            mode: "local",
            repoIdentifier: null,
            worktreePath: null,
            branch: "main",
            isPrimary: true,
            isImported: false,
            setupState: "not_required",
            setupTerminalSessionId: null,
            setupExitCode: null,
            setupFailedAt: null,
            createdAt: 1,
            ownedSubmodules: [],
          },
        ],
      },
      missingWorktreePaths: [],
      pendingFileEditApprovals: [],
      accumulatedFileChanges: [],
      managedCommands: [],
      heldUpdates: [],
      portForwards: [],
    },
  });
}

beforeEach(() => {
  installLegendListViewportMetrics();
  window.localStorage.clear();
  useAuthStore.setState({
    status: "signed-in",
    profile: {
      userId: "owner-1",
      userName: "Owner",
      email: "owner@example.com",
    },
    contextMetadata: { userId: "owner-1", username: "Owner" },
  });
  useComposerDraftStore.setState({ drafts: {} });
  useComposerRunSettingsStore.getState().resetForTests();
  useComposerHarnessMemoryStore.getState().resetForTests();
  useSettingsStore.setState({
    steerOnModEnterEnabled: true,
    defaultSelection: {
      harnessId: "claude",
      modelSlug: "claude-sonnet",
      profileId: null,
    },
  });
  resetFocusedComposerControlsForTests();
  submitCapture.onSubmitMessage = null;
  submitCapture.onSideChat = null;
  createChatCapture.calls.length = 0;
  organizationValue = null;
  useProjectsStore.setState({ projects: [] });
  epicHarness.install(seedDocWithChat, "editor");
  chatHarness.install("owner", []);
});

afterEach(() => {
  cleanup();
  chatHarness.teardown();
  epicHarness.teardown();
  __getOpenEpicRegistryForTests().disposeAll();
  resetFocusedComposerControlsForTests();
});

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

/**
 * `startSideChatFromComposer` (chat-tile.tsx): `/btw` from a queue-row edit
 * must release the edit it started - the "Editing" pill clears SYNCHRONOUSLY
 * on accept (matching the composer's own immediate draft clear), and the
 * queue item captured at that moment is cancelled only once the create
 * actually SUCCEEDS. Cancellation reads the value captured at accept time,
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
        content: SIDE_CHAT_CONTENT,
        settings: QUEUED_SETTINGS,
      });
      expect(accepted).toBe(true);
    });

    // Cleared synchronously on accept - before the create has resolved at all.
    expect(screen.queryByTestId("queue-edit-draft-pill")).toBeNull();
    expect(createChatCapture.calls).toHaveLength(1);
    expect(chatHarness.sent.some((frame) => frame.kind === "queueCancel")).toBe(
      false,
    );

    act(() => {
      createChatCapture.calls[0].callbacks.onSuccess({
        chatId: "side-chat-1",
        initialTurnStarted: false,
      });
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

    await waitFor(() => {
      expect(submitCapture.onSideChat).not.toBeNull();
    });
    const onSideChat = submitCapture.onSideChat;
    if (onSideChat === null) {
      throw new Error("expected ChatTile to wire onSideChat");
    }

    act(() => {
      const accepted = onSideChat({
        content: SIDE_CHAT_CONTENT,
        settings: QUEUED_SETTINGS,
      });
      expect(accepted).toBe(true);
    });

    expect(createChatCapture.calls).toHaveLength(1);

    act(() => {
      createChatCapture.calls[0].callbacks.onSuccess({
        chatId: "side-chat-2",
        initialTurnStarted: false,
      });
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
        content: SIDE_CHAT_CONTENT,
        settings: QUEUED_SETTINGS,
      });
      expect(accepted).toBe(true);
    });

    // The pill still clears on accept, regardless of the eventual outcome -
    // the composer's own draft clears immediately too, independent of the
    // create's result.
    expect(screen.queryByTestId("queue-edit-draft-pill")).toBeNull();

    expect(createChatCapture.calls).toHaveLength(1);
    act(() => {
      createChatCapture.calls[0].callbacks.onError(unrelatedCreateChatError());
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
        content: SIDE_CHAT_CONTENT,
        settings: QUEUED_SETTINGS,
      });
      expect(accepted).toBe(true);
    });

    expect(screen.queryByTestId("queue-edit-draft-pill")).toBeNull();
    expect(createChatCapture.calls).toHaveLength(1);

    // Start a NEW edit on a DIFFERENT queued item while A's create is still
    // pending - this is the exact overlap the refinement guards against.
    fireEvent.click(editButtons()[1]);
    await waitFor(() => {
      expect(editingPillQueueItemId()).toBe("queue-b");
    });

    act(() => {
      createChatCapture.calls[0].callbacks.onSuccess({
        chatId: "side-chat-a",
        initialTurnStarted: false,
      });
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

function renderChatTile(): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  render(
    <TestRouterProvider>
      <QueryClientProvider client={queryClient}>
        <RunnerHostProvider
          runnerHost={
            new MockRunnerHost({
              signInUrl: "https://example.com",
              authnBaseUrl: "https://auth.example.com",
              localHost: null,
              hosts: [],
              workspaceFolderPickerPaths: undefined,
              hasLocalHost: undefined,
              traycerCli: undefined,
            })
          }
        >
          <TooltipProvider>
            <OrganizationContext.Provider value={organizationValue}>
              <TestEpicSessionWrapper epicId={EPIC_ID}>
                <TabHostProvider hostId={CHAT_ARTIFACT.hostId}>
                  <ChatTile
                    node={CHAT_ARTIFACT}
                    viewTabId="tab-queue-edit-steer"
                    tileId="pane-queue-edit-steer"
                    isActive
                  />
                </TabHostProvider>
              </TestEpicSessionWrapper>
            </OrganizationContext.Provider>
          </TooltipProvider>
        </RunnerHostProvider>
      </QueryClientProvider>
    </TestRouterProvider>,
  );
}

async function waitForChatTileLoaded(): Promise<void> {
  await waitFor(() => {
    expect(
      document.querySelector('[data-testid^="chat-tile-pre-content-"]'),
    ).toBeNull();
  });
  await waitFor(() => {
    expect(screen.getByTestId("queued-message-rows")).not.toBeNull();
  });
}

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

/**
 * A project's main chat: what a send from the real tile puts on the wire. The
 * role is read back off the sent frame, never off the hook.
 */
describe("chat-tile sends a project's main chat its role", () => {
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
      act(() => {
        emitChatSnapshot(
          chatHarness.callbacks(),
          "owner",
          [],
          [...FIRST_TRANSCRIPT, first, compactionTurn(status, notApplied)],
        );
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
      view: {
        catalog,
        groups: { version: "0", groups: [], memberships: [] },
        appearances: [],
        taskLabels: {},
        ready,
        authenticationRequired: false,
        pending: [],
        failures: [],
      },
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
    organizationValue = view();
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
    organizationValue = organization(true, [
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
      const context = buildProjectContextBlock(
        projectFixture({ instructions: "Use pnpm." }),
      );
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
    act(() => {
      emitChatSnapshot(chatHarness.callbacks(), "owner", [], []);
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
        buildProjectContextBlock(projectFixture({ instructions: "Use pnpm." })),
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
      useComposerDraftStore.getState().drafts[CHAT_ARTIFACT.id]?.content,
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
        onSubmitMessage({
          content: typed("plan it better"),
          contentText: "plan it better",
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

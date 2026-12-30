/**
 * The Start page composer of a draft, for suites of a task started in a
 * project. The composer, its toolbar store, its send actions and every store
 * are real; the host (create requests, catalog reads, placement) and the editor
 * surface are stood in for. Import this before anything that loads them.
 */
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { StartPage } from "./project-composer-start-page";
import type { HostDirectoryEntry } from "@traycer-clients/shared/host-client/host-directory";
import "fake-indexeddb/auto";
import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import type { WorktreeWorkspaceSummaryV15 } from "@traycer/protocol/host/worktree-schemas";
import { hostQueryKeys } from "@/lib/query-keys";
import type { HostRpcRegistry } from "@/lib/host";
import type { JsonContent } from "@traycer/protocol/common/registry";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type { ComposerBodyProps } from "@/components/home/composer/composer-body";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ComposerPromptEditorHandle } from "@/components/chat/composer/composer-prompt-editor";
import { createComposerEditorIncarnation } from "@/lib/composer/composer-editor-incarnation";
import { mountTestSelectionAuthority } from "@/lib/host/test-support/selection-authority-fixture";
import { __resetTabNavigationControllerForTesting } from "@/lib/tab-navigation";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import { useComposerRunSettingsStore } from "@/stores/composer/composer-run-settings-store";
import type { ComposerToolbarStore } from "@/stores/composer/composer-toolbar-store";
import { useInitialChatHandoffStore } from "@/stores/epics/initial-chat-handoff-store";
import { draftRuntimeRegistry } from "@/stores/home/draft-runtime-registry";
import { useLandingProjectStore } from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";
import { useTabsStore } from "@/stores/tabs/store";
import { useWorkspaceFoldersStore } from "@/stores/workspace/workspace-folders-store";
import { useWorktreeIntentStagingStore } from "@/stores/worktree/worktree-intent-staging-store";

export const HOST_ID = "host-a";
export const OTHER_HOST_ID = "host-b";

/** What an ordinary new task starts with here: the person's last used. */
export const USUAL: ChatRunSettings = {
  ultracode: false,
  harnessId: "claude",
  model: "sonnet-5.5",
  permissionMode: "supervised",
  reasoningEffort: "medium",
  serviceTier: null,
  agentMode: "regular",
  profileId: null,
};

const world = vi.hoisted(() => ({
  /** The computer the composer is placed on. */
  hostId: "host-a",
  hostListeners: new Set<() => void>(),
  harnessRead: "success" as "pending" | "success" | "error",
  codexAvailable: true,
  catalogListeners: new Set<() => void>(),
  catalogCache: new Map<string, object>(),
  request: vi.fn<(method: string, payload: unknown) => Promise<unknown>>(),
  createTerminalAgent: vi.fn<(input: unknown) => Promise<void>>(),
  pollVerdict: "unknown" as "exists" | "absent" | "unknown",
  /** What the editor holds, as a send reads it. */
  content: null as JsonContent | null,
  body: null as ComposerBodyProps | null,
  queryClient: null as QueryClient | null,
}));

/** The computer's answers, changeable while a composer is drawn. */
export const computer = {
  setHarnessRead(read: "pending" | "success" | "error"): void {
    world.harnessRead = read;
    for (const listener of world.catalogListeners) listener();
  },
  setCodexAvailable(available: boolean): void {
    world.codexAvailable = available;
    for (const listener of world.catalogListeners) listener();
  },
  /** The computer has answered what `workspacePaths` are. */
  holdSummaries(
    workspacePaths: ReadonlyArray<string>,
    workspaces: ReadonlyArray<WorktreeWorkspaceSummaryV15>,
  ): void {
    world.queryClient?.setQueryData(
      hostQueryKeys.method<HostRpcRegistry, "worktree.listByWorkspacePaths">(
        world.hostId,
        "worktree.listByWorkspacePaths",
        {
          workspacePaths: [...workspacePaths],
          scriptRefs: [],
          forceRefresh: false,
        },
      ),
      { workspaces },
    );
  },
  answerPoll(verdict: "exists" | "absent" | "unknown"): void {
    world.pollVerdict = verdict;
  },
  /** Every `epic.create` answers with `answer` from here on. */
  onCreate(answer: () => Promise<unknown>): void {
    world.request.mockImplementation((method) =>
      method === "epic.create" ? answer() : Promise.resolve({}),
    );
  },
};

/** The payload of each `epic.create` sent so far. */
export function creates(): ReadonlyArray<unknown> {
  return world.request.mock.calls
    .filter(([method]) => method === "epic.create")
    .map(([, payload]) => payload);
}

export function valueAt(value: unknown, path: ReadonlyArray<string>): unknown {
  return path.reduce<unknown>(
    (at, key) =>
      typeof at === "object" && at !== null
        ? new Map(Object.entries(at)).get(key)
        : undefined,
    value,
  );
}

/** The message document a create carried. */
export function sentContent(payload: unknown): unknown {
  return valueAt(payload, ["chat", "initialMessage", "content"]);
}

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
  },
}));

function hostEntry(hostId: string): HostDirectoryEntry {
  return {
    hostId,
    label: "This computer",
    kind: "local",
    websocketUrl: "ws://127.0.0.1:0",
    version: "0.0.0-test",
    transportDialability: "dialable",
  };
}

interface ComposerHostClient {
  readonly resolveHostById: (hostId: string) => HostDirectoryEntry | null;
  readonly request: (method: string, payload: unknown) => Promise<unknown>;
  readonly requestWithOptions: ComposerHostClient["request"];
  readonly requestWithSignalRequiringHostMethodVersion: ComposerHostClient["request"];
  readonly getActiveHostId: () => string;
  readonly getRequestContextUserId: () => string;
  readonly getActiveHost: () => HostDirectoryEntry;
  readonly onChange: () => () => void;
}

function hostClient(): ComposerHostClient {
  const request = (method: string, payload: unknown): Promise<unknown> =>
    world.request(method, payload);
  return {
    request,
    requestWithOptions: request,
    requestWithSignalRequiringHostMethodVersion: request,
    getActiveHostId: () => world.hostId,
    resolveHostById: (hostId: string) =>
      hostId === world.hostId ? hostEntry(hostId) : null,
    getActiveHost: () => hostEntry(world.hostId),
    getRequestContextUserId: () => "user-a",
    onChange: () => () => undefined,
  };
}

vi.mock("@/lib/host", () => {
  const client = hostClient();
  return { useHostBinding: () => null, useHostClient: () => client };
});
vi.mock("@/lib/host/runtime", () => {
  const client = hostClient();
  return {
    useHostBinding: () => null,
    useHostClient: () => client,
    useOptionalHostClient: () => client,
    useHostRuntimeClient: () => client,
    getHostBindingSnapshot: () => ({
      hostClient: client,
      directory: { getLocalHostId: () => "host-a" },
    }),
  };
});

vi.mock("@/hooks/host/use-composer-placement", async () => {
  const React = await import("react");
  const clients = new Map<string, ComposerHostClient>();
  return {
    useComposerPlacement: () => {
      const hostId = React.useSyncExternalStore(
        (listener) => {
          world.hostListeners.add(listener);
          return () => world.hostListeners.delete(listener);
        },
        () => world.hostId,
      );
      const client = clients.get(hostId) ?? hostClient();
      clients.set(hostId, client);
      const target = {
        resolvedHostId: hostId,
        client,
        hostLabel: "This computer",
        isPinned: false,
        namedHostDead: false,
      };
      return {
        pin: {
          selection: null,
          setSelection: () => undefined,
          resolvedHostId: hostId,
          isPinned: false,
          latchOnFirstUse: () => undefined,
        },
        target,
        submitTarget: target,
        hostLabelFor: () => "This computer",
        followsEffective: true,
      };
    },
  };
});

vi.mock("@/hooks/harnesses/use-gui-harness-catalog", async (importOriginal) => {
  const React = await import("react");
  const { harnessRow } =
    await import("@/lib/sandboxes/__tests__/pending-send-fixtures");
  const model = (harnessId: string, slug: string) => ({
    harnessId,
    slug,
    label: slug,
    description: null,
    contextWindow: null,
    maxOutputTokens: null,
    defaultReasoningEffort: null,
    supportedReasoningEfforts: ["low", "medium", "high"].map((id) => ({
      id,
      label: id,
      description: null,
    })),
    defaultServiceTier: null,
    supportedServiceTiers: [],
    metadata: {},
  });
  /** One object per answer, as a query cache holds it. */
  const cached = (key: string, build: () => object): object => {
    const value = world.catalogCache.get(key) ?? build();
    world.catalogCache.set(key, value);
    return value;
  };
  const hostModels = (harnessId: string) =>
    harnessId === "codex"
      ? [model("codex", "gpt-6-astra"), model("codex", "gpt-older")]
      : [model("claude", "sonnet-5.5")];
  const useWorld = (): string =>
    React.useSyncExternalStore(
      (listener) => {
        world.catalogListeners.add(listener);
        return () => world.catalogListeners.delete(listener);
      },
      () => `${world.harnessRead}:${String(world.codexAvailable)}`,
    );
  return {
    ...(await importOriginal<
      typeof import("@/hooks/harnesses/use-gui-harness-catalog")
    >()),
    // What the model picker lists: the same harnesses as below.
    useGuiHarnessCatalogForClient: (client: object | null) => ({
      harnesses:
        client === null
          ? []
          : (["claude", "codex"] as const).map((id) => ({
              ...harnessRow(id, {}),
              models: hostModels(id),
              modelsLoading: false,
              modelsError: null,
            })),
      harnessesLoading: false,
      harnessesError: null,
      modelsLoading: false,
    }),
    useGuiHarnessesQueryForClient: (client: object | null) => {
      const answer = useWorld();
      const answered = client !== null && world.harnessRead === "success";
      return {
        data: answered
          ? cached(`harnesses:${answer}`, () => ({
              harnesses: [
                harnessRow("claude", {}),
                harnessRow("codex", { available: world.codexAvailable }),
              ],
            }))
          : undefined,
        isError: client !== null && world.harnessRead === "error",
        isPending: !answered,
      };
    },
    useGuiHarnessModelsQueryForClient: (
      client: object | null,
      harnessId: string,
    ) => {
      useWorld();
      return {
        data:
          client === null
            ? undefined
            : cached(`models:${harnessId}`, () => ({
                harnessId,
                models: hostModels(harnessId),
              })),
        isError: false,
        isPending: client === null,
      };
    },
  };
});

vi.mock("@/components/home/composer/composer-body", async () => {
  const React = await import("react");
  return {
    ComposerBody: (props: ComposerBodyProps) => {
      world.body = props;
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          "button",
          {
            type: "button",
            disabled: props.isSubmitting || !props.canSubmit,
            onClick: props.onSubmit,
          },
          "Submit landing",
        ),
        props.attachmentsStrip,
        props.topBanner,
      );
    },
  };
});

vi.mock("@/components/composer/use-staged-sandbox-send", () => ({
  useStagedSandboxSend: () => ({ intercept: () => false, line: null }),
  useStagedSandboxHandoff: () => undefined,
  useOpenLandingStagedTerminal: () => vi.fn(),
}));
vi.mock("@/hooks/agent/use-create-tui-agent", () => ({
  useCreateTuiAgentForClient: () => ({
    create: world.createTerminalAgent,
    isPending: false,
  }),
}));
vi.mock("@/lib/epics/epic-existence-poll", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pollEpicExistence: () => Promise.resolve(world.pollVerdict),
}));
vi.mock("@/providers/use-runner-host", () => ({
  useRunnerHostOrNull: () => null,
  useRunnerHost: () => ({
    signInUrl: "https://billing.test",
    fileDrops: {
      resolveDroppedFilePaths: () => Promise.resolve([]),
      copyDroppedFilePaths: (paths: readonly string[]) =>
        Promise.resolve(paths),
    },
  }),
}));
vi.mock("@/hooks/composer/use-landing-composer-paste", () => ({
  useLandingComposerPaste: () => ({
    onPaste: vi.fn(),
    onDrop: vi.fn(),
    onDragOver: vi.fn(),
    onDragEnter: vi.fn(),
    onDragLeave: vi.fn(),
    attachImageFiles: vi.fn(),
    runPendingImageJob: vi.fn(),
    isDraggingFiles: false,
    dragOverlayVariant: null,
    isIngestingImages: false,
    isResolvingFilePaths: false,
  }),
}));
vi.mock("@/hooks/composer/use-landing-image-fetcher", () => {
  const fetcher = () => Promise.resolve(null);
  return { useLandingImageFetcher: () => fetcher };
});
vi.mock("@/hooks/composer/use-composer-dictation", () => ({
  useComposerDictation: () => ({ control: null, preparing: null }),
}));
vi.mock("@/components/settings/host-scope/use-host-options", async () => {
  const { hostOptionsFixture } =
    await import("@/components/settings/host-scope/host-scope-fixture");
  return { useHostOptions: () => hostOptionsFixture({ hosts: [] }) };
});
vi.mock(
  "@/hooks/providers/use-providers-list-query",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/hooks/providers/use-providers-list-query")
    >()),
    useProvidersListForClient: () => ({ data: undefined, isError: false }),
  }),
);
vi.mock("@/hooks/providers/use-provider-pack-gate", () => ({
  useProviderPackGate: () => ({
    blocked: false,
    hint: null,
    preparing: null,
  }),
  useProviderPackGateForClient: () => ({
    blocked: false,
    hint: null,
    preparing: null,
  }),
}));
vi.mock("@/components/chat/composer/use-profile-eligibility-gate", () => ({
  useProfileEligibilityGate: () => ({
    disabled: false,
    profileLabel: null,
    enablePending: false,
    enableProfile: vi.fn(),
  }),
}));
vi.mock(
  "@/components/chat/composer/use-profile-rate-limit-switch-prompt",
  () => ({
    useProfileRateLimitSwitchPrompt: () => ({ kind: "hidden" }),
  }),
);
vi.mock("@/hooks/providers/use-refresh-providers-list-on-turn", () => ({
  useRefreshProvidersListOnTurn: () => undefined,
}));
vi.mock("@/hooks/providers/use-resolved-seeded-profile-id", () => ({
  useResolvedSeededProfileId: (_harnessId: string, profileId: string | null) =>
    profileId,
}));
vi.mock("@/hooks/command-palette/use-register-composer-controls", () => ({
  useRegisterFocusedComposerControls: () => undefined,
}));
vi.mock("@/hooks/sandboxes/use-sandbox-agent-gate", () => ({
  useSandboxAgentGate: () => ({ blocked: false, hint: null, notice: null }),
}));
vi.mock("@/hooks/sandboxes/use-staged-send-sign-in-check", () => ({
  useStagedSendSignInCheck: () => ({
    check: () => null,
    beforeSend: () => Promise.resolve(null),
  }),
}));
vi.mock("@/hooks/sandboxes/use-team-sandbox-harness-blocked", () => ({
  useTeamSandboxHarnessGate: () => () => false,
  useTeamSandboxHarnessBlocked: () => () => false,
}));
vi.mock("@/hooks/sandboxes/use-on-team-sandbox", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSandboxHostConfiguration: () => null,
}));
vi.mock("@/hooks/sandboxes/use-sandbox-traycer-models-query", () => ({
  useSandboxTraycerModels: () => ({ data: undefined }),
}));
vi.mock("@/hooks/workspace/use-resolved-workspace-folders-query", () => ({
  useResolvedWorkspaceFolders: () => ({ folders: [], isLoading: false }),
}));
vi.mock("@/lib/composer/workspace-composer-availability", () => ({
  deriveFolderlessAllowedWorkspaceAvailability: () => ({
    disabledHint: null,
  }),
  workspaceComposerCanStart: () => true,
}));
vi.mock(
  "@/components/home/composer/surface-activity-hooks",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useSurfaceActivity: () => true,
  }),
);
vi.mock("@/components/chat/composer/picker/use-composer-picker-items", () => ({
  useComposerPickerItems: () => undefined,
}));
vi.mock(
  "@/hooks/composer/use-workspace-mention-roots",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useLandingComposerMentionRoots: () => [],
  }),
);

export function renderStartPage(pageDraftId: string, extra: ReactNode): void {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  world.queryClient = queryClient;
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <StartPage pageDraftId={pageDraftId} />
        {extra}
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

/** A new id each time: a sent draft's id is retired and is not drawn again. */
let draftCount = 0;

export function nextDraftId(): string {
  draftCount += 1;
  return `project-draft-${String(draftCount)}`;
}

export function toolbar(): ComposerToolbarStore {
  if (world.body === null) throw new Error("no composer is drawn");
  return world.body.toolbarStore;
}

export function doc(lines: ReadonlyArray<string>): JsonContent {
  return {
    type: "doc",
    content: lines.map((text) => ({
      type: "paragraph",
      content: [{ type: "text", text }],
    })),
  };
}

/** The person writes `content` in the composer's editor. */
export function write(content: JsonContent): void {
  const incarnation = createComposerEditorIncarnation();
  const body = world.body;
  if (body === null) throw new Error("no composer is drawn");
  world.content = content;
  const handle: ComposerPromptEditorHandle = {
    isReady: () => true,
    getEditorIncarnation: () => incarnation,
    hasFocus: () => false,
    focus: () => undefined,
    focusAtEnd: () => undefined,
    getJSON: () => world.content ?? content,
    isEmpty: () => false,
    projectHostDraft: () => true,
    resetContent: () => undefined,
    insertFileAttachment: () => false,
    settleFileAttachment: () => false,
    insertPlainText: () => undefined,
    clear: () => undefined,
    setContent: () => undefined,
    syncContent: () => undefined,
    insertImageAttachments: () => undefined,
    insertMentionAttachment: () => false,
    beginPathInsertion: () => null,
    rewriteImageAttachmentHashById: () => false,
    removeImageAttachmentById: () => undefined,
    insertDictatedText: () => undefined,
    draftGeneration: () => 0,
    dismissActiveSuggestion: () => false,
  };
  body.editorRef.current = handle;
  act(() => {
    body.onDocumentChange(content, { from: 1, to: 1 });
  });
}

export async function send(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Submit landing" }));
    await Promise.resolve();
  });
}

export async function pickProject(name: string): Promise<void> {
  await userEvent.click(screen.getByTestId("landing-project-chip"));
  await userEvent.click(await screen.findByRole("menuitemradio", { name }));
}

export function draftSettings(draftId: string): ChatRunSettings | null {
  return (
    useLandingDraftStore.getState().drafts.find((draft) => draft.id === draftId)
      ?.settings ?? null
  );
}

export function lastUsed(): ChatRunSettings | null {
  return useComposerRunSettingsStore.getState().getGlobalRunSettings(HOST_ID);
}

function resetStores(): void {
  __resetTabNavigationControllerForTesting();
  draftRuntimeRegistry.resetForTesting();
  window.localStorage.clear();
  useInitialChatHandoffStore.getState().resetForTests();
  useComposerRunSettingsStore.getState().resetForTests();
  useComposerHarnessMemoryStore.getState().resetForTests();
  useWorktreeIntentStagingStore.getState().resetForTests();
  useWorkspaceFoldersStore.setState({ byHost: {} });
  useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
  useLandingProjectStore.setState(
    useLandingProjectStore.getInitialState(),
    true,
  );
  useTabsStore.setState(useTabsStore.getInitialState(), true);
  useProjectsStore.setState({ projects: [] });
  useProjectSurfaceStore.setState({
    page: null,
    createDialog: null,
    newTaskRequest: null,
    deleteDialog: null,
  });
}

/** A signed-in person on {@link HOST_ID} whose last used is {@link USUAL}. */
export function setUpComposerWorld(): void {
  resetStores();
  world.hostId = HOST_ID;
  world.harnessRead = "success";
  world.codexAvailable = true;
  world.catalogCache.clear();
  world.pollVerdict = "unknown";
  world.content = null;
  world.body = null;
  world.request.mockReset();
  computer.onCreate(() => Promise.resolve({ roomInfo: null }));
  world.createTerminalAgent.mockReset();
  world.createTerminalAgent.mockResolvedValue(undefined);
  useAuthStore
    .getState()
    .setSignedIn(
      { userId: "user-a", userName: "U", email: "u@example.com" },
      { userId: "user-a", username: "U" },
      [],
    );
  useSettingsStore.setState({
    defaultSelection: {
      harnessId: "claude",
      modelSlug: "sonnet-5.5",
      profileId: null,
    },
    defaultPermission: "supervised",
    defaultReasoning: "medium",
    // A suite of the instruction block turns this on; the others read what a
    // project alone adds.
    suggestMarkingTasksDone: false,
  });
  mountTestSelectionAuthority({
    hosts: [
      {
        hostId: HOST_ID,
        kind: "local",
        teamOwned: false,
        route: "relay" as const,
      },
    ],
    localHostId: HOST_ID,
    readyComputers: [HOST_ID],
  });
  useComposerRunSettingsStore
    .getState()
    .setGlobalRunSettings(HOST_ID, USUAL, 1);
}

export function tearDownComposerWorld(): void {
  cleanup();
  resetStores();
  useAuthStore.getState().setSignedOut();
}

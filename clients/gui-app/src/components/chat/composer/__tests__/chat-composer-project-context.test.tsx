/**
 * "Add project context" in the real `ChatComposer`: when it is offered, and the
 * chip it puts in the attachment strip. The composer's context provider, the
 * project hooks, the attach control, the strip and the draft and projects
 * stores are real. What pressing Send does with the mark is
 * `use-chat-composer-submit-project-context.test.tsx`.
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatComposer } from "@/components/chat/composer/chat-composer";
import { NO_PROVIDER_FALLBACK } from "@/components/chat/fallback/fallback-state";
import { TooltipProvider } from "@/components/ui/tooltip";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextBlock } from "@/lib/projects/project-context-block";
import type { Project } from "@/lib/projects/project-model";
import {
  readComposerDraftSnapshot,
  useComposerDraftStore,
} from "@/stores/composer/composer-draft-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const viewport = vi.hoisted(() => ({ phone: false }));

vi.mock("@/hooks/ui/use-mobile-viewport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/ui/use-mobile-viewport")>()),
  useIsMobileViewport: () => viewport.phone,
}));

vi.mock("@/components/home/hooks/use-composer-toolbar-store", async () => {
  const { createComposerToolbarStore } =
    await import("@/stores/composer/composer-toolbar-store");
  const store = createComposerToolbarStore({
    purpose: "run",
    reasoningFallback: "model-default",
    seedKey: "chat-composer-project-context-test",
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
  return { useComposerToolbarStore: () => store };
});

vi.mock("@/lib/layout-overrides", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/layout-overrides")>()),
  useReadingWidthStyle: () => ({ className: "", maxWidth: "100%" }),
}));

vi.mock("@/components/home/composer/composer-shell", () => ({
  ComposerShell: (props: {
    readonly attachmentsStrip: ReactNode;
    readonly toolbar: ReactNode;
  }) => (
    <>
      {props.attachmentsStrip}
      {props.toolbar}
    </>
  ),
}));

vi.mock("../chat-composer-toolbar-slot", async () => {
  const { ComposerAttachImageButton } =
    await import("@/components/home/toolbar/composer-attach-image-button");
  return {
    ChatComposerToolbarSlot: (props: {
      readonly onAttachImages: (files: ReadonlyArray<File>) => void;
    }) => <ComposerAttachImageButton onAttachImages={props.onAttachImages} />,
  };
});

// A chat composer on a sandbox host refuses an unrunnable agent at Send;
// nothing in this suite sits on one, nor on a resting sandbox's chat.
vi.mock("@/hooks/sandboxes/use-sandbox-agent-gate", () => ({
  useSandboxAgentGate: () => ({ blocked: false, hint: null, notice: null }),
  useRestingSandboxAgentGate: () => ({
    blocked: false,
    hint: null,
    notice: null,
  }),
}));

// A chat composer on a sandbox host refuses an unrunnable agent at Send;
// nothing in this suite sits on one, nor on a resting sandbox's chat.
vi.mock("@/hooks/sandboxes/use-sandbox-list-query", () => ({
  useSandboxList: () => ({ data: { sandboxes: [] } }),
}));

vi.mock("@/hooks/chats/use-chat-prestart-runtime", () => ({
  useChatPrestartRuntime: () => ({ mutate: () => undefined }),
}));
vi.mock("@/hooks/host/use-host-supports-method", () => ({
  useHostMethodSupport: () => true,
  useHostMethodSchemaVersion: (_hostId: string | null, method: string) =>
    method === "epic.updateChatRunSettings" ? { major: 1, minor: 2 } : null,
}));
vi.mock("../picker/use-composer-picker-items", () => ({
  useComposerPickerItems: () => undefined,
}));

vi.mock("@/providers/use-runner-host", () => ({
  useRunnerHost: () => ({ fileDrops: {} }),
  useRunnerHostOrNull: () => null,
}));
vi.mock("@/hooks/host/use-tab-host-client", () => ({
  useTabHostClient: () => ({}),
}));
vi.mock("@/components/epic-canvas/hooks/use-tab-host-id", () => ({
  useTabHostId: () => "host-1",
}));
vi.mock("@/hooks/composer/use-workspace-mention-roots", () => ({
  useWorkspaceMentionRoots: () => ["/repo"],
}));
vi.mock("@/lib/attachments/use-attachment-blob-src", () => ({
  useEpicAttachmentBytesPresence: () => null,
}));
vi.mock(
  "@/components/epic-tabs/pane-visibility-context",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/components/epic-tabs/pane-visibility-context")
    >()),
    usePaneFocused: () => true,
  }),
);
vi.mock("@/components/epic-canvas/canvas/tab-body-selected-context", () => ({
  useTabBodySelected: () => true,
}));
vi.mock("@/hooks/use-epic-store", () => ({
  useMaybeEpicStore: () => null,
}));
vi.mock("@/lib/epic-selectors", () => ({
  useRegisteredEpicTitle: () => null,
}));
vi.mock("@/lib/composer/workspace-composer-availability", () => ({
  workspaceComposerCanStart: () => true,
}));
vi.mock("../use-chat-composer-draft", () => ({
  useChatComposerDraft: () => ({
    initialContent: null,
    initialSelection: null,
    draftContent: { type: "doc", content: [{ type: "paragraph" }] },
    draftHasText: false,
    draftHasImages: false,
    handleDocumentChange: () => undefined,
    handleSelectionChange: () => undefined,
  }),
}));
vi.mock("@/hooks/drafts/use-chat-composer-draft-authority", () => ({
  useChatComposerDraftAuthority: () => ({ noteEdit: () => undefined }),
}));
vi.mock("@/hooks/composer/use-composer-dictation", () => ({
  useComposerDictation: () => ({
    dictationControl: null,
    dictationPreparing: false,
  }),
}));
vi.mock("@/hooks/composer/use-composer-paste", () => ({
  isAttachmentIngestPending: () => false,
  useComposerHashPaste: () => ({
    onPaste: () => undefined,
    onDrop: () => undefined,
    onDragOver: () => undefined,
    onDragEnter: () => undefined,
    onDragLeave: () => undefined,
    attachImageFiles: () => undefined,
    dragOverlayVariant: null,
    isIngestingImages: false,
    isResolvingFilePaths: false,
    runPendingImageJob: () => undefined,
  }),
}));
vi.mock("@/hooks/composer/use-composer-pending-image-ingest", () => ({
  useComposerPendingImageIngest: () => ({
    ingestPastedComposerImages: () => undefined,
    reingestPendingImages: () => undefined,
    noteContentImages: () => undefined,
  }),
}));
vi.mock("../use-composer-reingest-on-replacement", () => ({
  useComposerReingestOnReplacement: () => undefined,
}));
vi.mock("../use-provider-reauth-gate", () => ({
  useProviderReauthGate: () => ({
    signedOut: false,
    providerId: null,
    reason: null,
    state: null,
    profileId: null,
    profileLabel: null,
  }),
}));
vi.mock("../use-profile-eligibility-gate", () => ({
  useProfileEligibilityGate: () => ({
    disabled: false,
    profileLabel: null,
    enablePending: false,
    enableProfile: () => undefined,
  }),
}));
vi.mock("@/hooks/providers/use-provider-pack-gate", () => ({
  useProviderPackGateForClient: () => ({
    blocked: false,
    hint: null,
    preparing: null,
  }),
}));
vi.mock("../use-profile-rate-limit-switch-prompt", () => ({
  useProfileRateLimitSwitchPrompt: () => ({
    kind: "hidden",
    dismiss: () => undefined,
  }),
}));
vi.mock(
  "@/components/chat/fallback/use-settled-routing-card-offers-switch",
  () => ({
    useComposerRateLimitAdvisory: () => null,
  }),
);
vi.mock("@/hooks/providers/use-refresh-providers-list-on-turn", () => ({
  useRefreshProvidersListOnTurn: () => undefined,
}));
vi.mock("../use-task-profile-rate-limit-switch", () => ({
  useTaskProfileRateLimitSwitch: () => ({
    affectedChatCount: 0,
    switchOtherTaskChats: () => undefined,
  }),
}));
vi.mock("../use-chat-composer-submit", () => ({
  useChatComposerSubmit: () => ({
    submitDraft: () => undefined,
    steerConflict: {
      open: false,
      onOpenChange: () => undefined,
      onRestart: () => undefined,
      changed: null,
    },
    annotationPreparationPending: false,
  }),
}));

vi.mock("@/components/chat/fallback/chat-composer-fallback-banners", () => ({
  ChatComposerFallbackBanners: () => null,
}));
vi.mock("../chat-composer-banner-portal", () => ({
  ChatComposerBannerPortal: () => null,
}));
vi.mock("../profile-rate-limit-switch-banner", () => ({
  ProfileRateLimitSwitchBanner: () => null,
}));
vi.mock("../profile-disabled-banner", () => ({
  ProfileDisabledBanner: () => null,
}));
vi.mock("../provider-reauth-banner", () => ({
  ProviderReauthBanner: () => null,
}));
vi.mock("@/components/onboarding/first-task-guide", () => ({
  FirstTaskChatGuide: () => null,
}));
vi.mock("../composer-attachment-drop-zone", () => ({
  ComposerAttachmentDropZone: (props: { readonly children: ReactNode }) =>
    props.children,
}));
vi.mock("@/components/home/composer/composer-workspace-mode-row", () => ({
  ComposerWorkspaceRow: () => null,
}));
vi.mock("../chat-composer-editor-slot", () => ({
  ChatComposerEditorSlot: () => null,
}));
vi.mock("@/components/chat/segments/steer-settings-conflict-dialog", () => ({
  SteerSettingsConflictDialog: () => null,
}));

const EPIC_ID = "epic-1";
const CHAT_ID = "chat-project-context";
const ADD = "Add project context";
const LEAVE_OUT = "Leave out project context";
const CHIP = "project-context-chip";
const FILED = [
  { taskId: EPIC_ID, title: "Task", addedAt: 1, startedByMainChat: false },
];

function filedProject(): Project {
  return projectFixture({ description: "Background", tasks: FILED });
}

beforeEach(() => {
  viewport.phone = false;
  useProjectsStore.setState({ projects: [filedProject()] });
});

afterEach(() => {
  cleanup();
  useComposerDraftStore.setState({ drafts: {} });
  useProjectsStore.setState({ projects: [] });
});

function mountComposer(): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider delayDuration={0}>
        <ChatComposer
          taskId={CHAT_ID}
          isActive
          sendDisabled={false}
          sendDisabledHint={null}
          mentionRoots={[]}
          fallbackToGlobalMentionRoots={false}
          currentEpicId={EPIC_ID}
          viewTabId={null}
          settingsSeed={null}
          fallbackSettingsSeed={null}
          providerFallback={NO_PROVIDER_FALLBACK}
          onSubmitMessage={null}
          onSideChat={null}
          onSettingsChange={null}
          activeTurnStatus={null}
          steerCapable={false}
          steerProtocolSupported={false}
          autoPermissionModeProtocolSupported={null}
          ultracodeProtocolSupported={false}
          getDraftBlobBridgeSupported={() => false}
          getActiveTurnForSteer={() => null}
          editingQueueItemId={null}
          onCancelQueueEdit={null}
          hasPendingApprovals={false}
          stopDisabled={false}
          onStopTurn={null}
          workspaceControls={null}
          workspaceAvailability={{ status: "ready", disabledHint: null }}
          topSpacing="normal"
          topSlot={null}
          suggestedPrompt={undefined}
          restingSandbox={null}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function addButton(): HTMLElement | null {
  return screen.queryByRole("button", { name: ADD });
}

describe("a chat composer's Add project context", () => {
  it.each([
    { where: "a task in no project", projects: [], phone: false },
    {
      where: "a task in a project with nothing to send",
      projects: [projectFixture({ tasks: FILED })],
      phone: false,
    },
    {
      where: "a task in an archived project",
      projects: [{ ...filedProject(), archived: true }],
      phone: false,
    },
    { where: "a phone", projects: [filedProject()], phone: true },
  ])("is not offered for $where", ({ projects, phone }) => {
    viewport.phone = phone;
    useProjectsStore.setState({ projects });

    mountComposer();

    expect(addButton()).toBeNull();
  });

  it("marks the draft once, without writing into it, and shows the chip", () => {
    mountComposer();
    const before = readComposerDraftSnapshot(CHAT_ID).content;
    expect(screen.queryByTestId(CHIP)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: ADD }));

    expect(screen.getByTestId(CHIP).textContent).toContain("Project context");
    expect(addButton()?.hasAttribute("disabled")).toBe(true);
    expect(readComposerDraftSnapshot(CHAT_ID).content).toEqual(before);
  });

  it("previews what will be sent", () => {
    mountComposer();
    fireEvent.click(screen.getByRole("button", { name: ADD }));

    fireEvent.click(screen.getByRole("button", { name: "Project context" }));

    expect(screen.getByRole("dialog").querySelector("pre")?.textContent).toBe(
      buildProjectContextBlock(filedProject()),
    );
  });

  it("can be removed, and added again", () => {
    mountComposer();
    fireEvent.click(screen.getByRole("button", { name: ADD }));

    fireEvent.click(screen.getByRole("button", { name: LEAVE_OUT }));

    expect(screen.queryByTestId(CHIP)).toBeNull();
    expect(addButton()?.hasAttribute("disabled")).toBe(false);
  });

  it("forgets the mark for another project the task moves to, and offers adding again", () => {
    mountComposer();
    fireEvent.click(screen.getByRole("button", { name: ADD }));

    act(() => {
      useProjectsStore.setState({
        projects: [{ ...filedProject(), id: "project-b", name: "Project B" }],
      });
    });

    expect(screen.queryByTestId(CHIP)).toBeNull();
    expect(addButton()?.hasAttribute("disabled")).toBe(false);
  });

  it("drops the chip and the button when the project is archived", () => {
    mountComposer();
    fireEvent.click(screen.getByRole("button", { name: ADD }));

    act(() => {
      useProjectsStore.setState({
        projects: [{ ...filedProject(), archived: true }],
      });
    });

    expect(screen.queryByTestId(CHIP)).toBeNull();
    expect(addButton()).toBeNull();
  });

  it("drops the chip and the button when the task leaves its project", () => {
    mountComposer();
    fireEvent.click(screen.getByRole("button", { name: ADD }));

    act(() => {
      useProjectsStore.setState({ projects: [] });
    });

    expect(screen.queryByTestId(CHIP)).toBeNull();
    expect(addButton()).toBeNull();
  });
});

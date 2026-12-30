/**
 * "Attach project context" in the REAL `ChatComposer`: when it is offered, and
 * what pressing it sends. The composer's context provider, the project hook,
 * the Attach control, the paste hook's file route and the editor are real; the
 * host client, whose `drafts.putBlob` is observed, and the reads around the
 * composer are answered. The toolbar slot is stood in for by the real
 * `ComposerAttachImageButton` alone.
 */
import {
  forwardRef,
  useCallback,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonContent } from "@traycer/protocol/common/registry";
import {
  recordNegotiatedHostManifest,
  resetNegotiatedManifests,
} from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import type { ChatRunSettings } from "@traycer/protocol/host/agent/gui/subscribe";
import type { GuiHarnessOption } from "@traycer/protocol/host/index";
import type { ProviderCliState } from "@traycer/protocol/host/provider-schemas";
import type { ComposerPromptEditorHandle } from "@/components/chat/composer/composer-prompt-editor";
import { ChatComposer } from "@/components/chat/composer/chat-composer";
import { NO_PROVIDER_FALLBACK } from "@/components/chat/fallback/fallback-state";
import { ComposerAttachImageButton } from "@/components/home/toolbar/composer-attach-image-button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UNUSED_REQUESTER } from "@/lib/composer/__tests__/file-attachment-fixtures";
import { installFreshIndexedDb } from "@/lib/composer/__tests__/fake-idb";
import { nodesOfType } from "@/lib/composer/__tests__/file-drop-fixtures";
import type { FileAttachmentUploadClient } from "@/lib/composer/file-attachment-upload";
import {
  containsFileAttachments,
  containsPendingFileAttachment,
} from "@/lib/composer/file-attachments";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { buildProjectContextFile } from "@/lib/projects/project-context-file";
import type { Project } from "@/lib/projects/project-model";
import {
  harnessRow,
  providerRow,
} from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import {
  installHostDirectoryRows,
  resetHostDirectoryRows,
  sandboxHostEntry,
} from "@/lib/sandboxes/__tests__/sandbox-host-directory-fixture";
import { useComposerDraftStore } from "@/stores/composer/composer-draft-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const answers = vi.hoisted(() => ({
  harnesses: [] as ReadonlyArray<GuiHarnessOption>,
  providers: [] as ReadonlyArray<ProviderCliState>,
  phone: false,
  client: null as FileAttachmentUploadClient | null,
  document: null as JsonContent | null,
  editorHandle: null as ComposerPromptEditorHandle | null,
}));

const host = vi.hoisted(() => ({
  requestWithOptions: vi.fn<FileAttachmentUploadClient["requestWithOptions"]>(),
}));

function modelOption(harnessId: string, slug: string) {
  return {
    harnessId,
    slug,
    label: slug,
    description: null,
    isDefault: true,
    contextWindow: null,
    maxOutputTokens: null,
    defaultReasoningEffort: null,
    supportedReasoningEfforts: [],
    defaultServiceTier: null,
    supportedServiceTiers: [],
    metadata: {},
  };
}

// Stable references: a fresh list per render pushes a new catalog each time.
const MODELS: Readonly<Record<string, { readonly models: unknown[] }>> = {
  traycer: { models: [modelOption("traycer", "claude-sonnet-5.5")] },
};

vi.mock("@/hooks/ui/use-mobile-viewport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/ui/use-mobile-viewport")>()),
  useIsMobileViewport: () => answers.phone,
}));
vi.mock("@/hooks/harnesses/use-gui-harness-catalog", () => ({
  useGuiHarnessesQueryForClient: () => ({
    data: { harnesses: answers.harnesses },
  }),
  useGuiHarnessModelsQueryForClient: (_client: unknown, harnessId: string) => ({
    data: MODELS[harnessId],
  }),
}));
vi.mock("@/hooks/sandboxes/use-sandbox-traycer-models-query", () => ({
  useSandboxTraycerModels: () => ({ data: undefined }),
}));
vi.mock("@/hooks/providers/use-providers-list-query", () => ({
  useProvidersListForClient: () => ({
    data: { providers: answers.providers },
  }),
}));
vi.mock("@/hooks/providers/use-tab-providers-list-query", () => ({
  useTabProvidersList: () => ({ data: { providers: answers.providers } }),
}));
vi.mock("@/hooks/sandboxes/use-sandbox-catalogue-query", () => ({
  useSandboxCatalogue: () => ({
    data: undefined,
    isFetching: false,
    refetch: () => undefined,
  }),
}));
vi.mock("@/hooks/sandboxes/use-sandbox-list-query", () => ({
  useSandboxRow: () => undefined,
  useSandboxHostListed: () => false,
}));
vi.mock("@/hooks/epic/use-epic-tile-navigation", () => ({
  useEpicTileNavigation: () => ({ openTile: () => null }),
}));
vi.mock("@/hooks/environment/use-environment-reads", () => ({
  useEnvironmentStatusRead: () => ({
    supported: true,
    data: { principal: { kind: "personal" } },
    isError: false,
  }),
}));
vi.mock("@/hooks/environment/use-environment-list-query", () => ({
  useEnvironmentListQuery: () => ({ data: { environments: [] } }),
}));
vi.mock("@/lib/host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/host")>()),
  useHostClient: () => null,
}));
vi.mock("@/hooks/command-palette/use-register-composer-controls", () => ({
  useRegisterFocusedComposerControls: () => undefined,
}));
vi.mock("@/hooks/providers/use-resolved-seeded-profile-id", () => ({
  useResolvedSeededProfileId: (_harnessId: string, profileId: string | null) =>
    profileId,
}));
vi.mock("@/hooks/providers/use-providers-set-profile-enabled-mutation", () => ({
  useProvidersSetProfileEnabledForClient: () => ({ mutate: () => undefined }),
  useProviderProfileEnablementPending: () => () => false,
}));
vi.mock("@/components/chat/composer/use-chat-composer-submit", () => ({
  useChatComposerSubmit: () => ({
    submitDraft: () => undefined,
    steerConflict: {
      open: false,
      onOpenChange: () => undefined,
      onRestart: () => undefined,
      changed: null,
    },
    annotationPreparationPending: false,
    handover: {
      busy: false,
      notice: null,
      clear: () => undefined,
      refuse: () => undefined,
      attempt: () => null,
      onTabBlocked: () => undefined,
    },
  }),
}));
vi.mock("@/components/chat/segments/steer-settings-conflict-dialog", () => ({
  SteerSettingsConflictDialog: () => null,
}));
vi.mock("@/components/chat/composer/provider-reauth-banner", () => ({
  ProviderReauthBanner: () => null,
}));
vi.mock("@/hooks/chats/use-chat-prestart-runtime", () => ({
  useChatPrestartRuntime: () => ({ mutate: () => undefined }),
}));
vi.mock("@/hooks/host/use-host-supports-method", () => ({
  useHostMethodSupport: () => false,
  useHostMethodSchemaVersion: () => null,
}));
vi.mock("@/components/chat/composer/picker/use-composer-picker-items", () => ({
  useComposerPickerItems: () => undefined,
}));
vi.mock("@/lib/layout-overrides", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/layout-overrides")>()),
  useReadingWidthStyle: () => ({ className: "", maxWidth: "100%" }),
}));
vi.mock("@/providers/use-runner-host", () => ({
  useRunnerHost: () => ({ fileDrops: {} }),
}));
vi.mock("@/hooks/host/use-tab-host-client", () => ({
  useTabHostClient: () => answers.client,
}));
vi.mock(
  import("@/components/epic-canvas/hooks/use-tab-host-id"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    useTabHostId: () => "host-tab",
  }),
);
vi.mock("@/hooks/host/use-reactive-local-host-id", () => ({
  useReactiveLocalHostId: () => "host-tab",
}));
vi.mock("@/hooks/composer/use-workspace-mention-roots", () => ({
  useWorkspaceMentionRoots: () => [],
}));
vi.mock("@/lib/attachments/use-attachment-blob-src", () => ({}));
vi.mock("@/hooks/use-epic-store", () => ({
  useMaybeEpicStore: () => null,
}));
vi.mock("@/lib/epic-selectors", () => ({
  useRegisteredEpicTitle: () => null,
}));

const EMPTY_DOCUMENT: JsonContent = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

// The document the editor reports is what is read back from the draft.
vi.mock("@/components/chat/composer/use-chat-composer-draft", () => ({
  useChatComposerDraft: () => {
    const [draftContent, setDraftContent] =
      useState<JsonContent>(EMPTY_DOCUMENT);
    return {
      heardClear: 0,
      initialContent: EMPTY_DOCUMENT,
      initialSelection: null,
      draftContent,
      draftHasText: true,
      draftHasImages: false,
      draftHasFiles: containsFileAttachments(draftContent),
      draftHasPendingFile: containsPendingFileAttachment(draftContent),
      handleDocumentChange: (content: JsonContent) => {
        answers.document = content;
        setDraftContent(content);
      },
      handleSelectionChange: () => undefined,
    };
  },
}));
vi.mock("@/hooks/drafts/use-chat-composer-draft-authority", () => ({
  useChatComposerDraftAuthority: () => ({ noteEdit: () => undefined }),
}));
// The real editor, keeping its handle: a file goes in once `isReady()`.
vi.mock(
  "@/components/chat/composer/composer-prompt-editor",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/components/chat/composer/composer-prompt-editor")
      >();
    const HandleKeepingEditor = forwardRef<
      ComposerPromptEditorHandle,
      ComponentProps<typeof actual.ComposerPromptEditor>
    >((props, ref) => {
      const keepHandle = useCallback(
        (handle: ComposerPromptEditorHandle | null): void => {
          answers.editorHandle = handle;
          if (typeof ref === "function") ref(handle);
          else if (ref !== null) ref.current = handle;
        },
        [ref],
      );
      return <actual.ComposerPromptEditor {...props} ref={keepHandle} />;
    });
    HandleKeepingEditor.displayName = "HandleKeepingEditor";
    return { ...actual, ComposerPromptEditor: HandleKeepingEditor };
  },
);
vi.mock("@/hooks/composer/use-composer-dictation", () => ({
  useComposerDictation: () => ({
    dictationControl: null,
    dictationPreparing: false,
  }),
}));
vi.mock("@/hooks/composer/use-composer-pending-image-ingest", () => ({
  useComposerPendingImageIngest: () => ({
    ingestPastedComposerImages: () => undefined,
    reingestPendingImages: () => undefined,
    noteContentImages: () => undefined,
  }),
}));
vi.mock(
  "@/components/chat/composer/use-composer-reingest-on-replacement",
  () => ({
    useComposerReingestOnReplacement: () => undefined,
  }),
);
vi.mock(
  "@/components/chat/composer/use-profile-rate-limit-switch-prompt",
  () => ({
    useProfileRateLimitSwitchPrompt: () => ({
      kind: "hidden",
      dismiss: () => undefined,
    }),
  }),
);
vi.mock(
  "@/components/chat/fallback/use-settled-routing-card-offers-switch",
  () => ({ useComposerRateLimitAdvisory: () => null }),
);
vi.mock("@/hooks/providers/use-refresh-providers-list-on-turn", () => ({
  useRefreshProvidersListOnTurn: () => undefined,
}));
vi.mock(
  "@/components/chat/composer/use-task-profile-rate-limit-switch",
  () => ({
    useTaskProfileRateLimitSwitch: () => ({
      affectedChatCount: 0,
      switchOtherTaskChats: () => undefined,
    }),
  }),
);
vi.mock("@/components/chat/fallback/chat-composer-fallback-banners", () => ({
  ChatComposerFallbackBanners: () => null,
}));
vi.mock("@/components/chat/composer/chat-composer-banner-portal", () => ({
  ChatComposerBannerPortal: () => null,
}));
vi.mock("@/components/onboarding/first-task-guide", () => ({
  FirstTaskChatGuide: () => null,
}));
vi.mock("@/components/chat/composer/composer-attachment-drop-zone", () => ({
  ComposerAttachmentDropZone: (props: { readonly children: ReactNode }) =>
    props.children,
}));
vi.mock(
  "@/components/home/composer/composer-shell",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/components/home/composer/composer-shell")
    >()),
    ComposerShell: (props: {
      readonly editor: ReactNode;
      readonly toolbar: ReactNode;
    }) => (
      <>
        {props.editor}
        {props.toolbar}
      </>
    ),
  }),
);
vi.mock("@/components/chat/composer/chat-composer-toolbar-slot", async () => {
  const { ComposerAttachImageButton } =
    await import("@/components/home/toolbar/composer-attach-image-button");
  return {
    ChatComposerToolbarSlot: (props: {
      readonly onAttachImages: (files: ReadonlyArray<File>) => void;
      readonly onAttachFiles: (files: ReadonlyArray<File>) => void;
    }) => (
      <ComposerAttachImageButton
        onAttachImages={props.onAttachImages}
        onAttachFiles={props.onAttachFiles}
      />
    ),
  };
});

const SETTINGS: ChatRunSettings = {
  ultracode: false,
  harnessId: "traycer",
  model: "claude-sonnet-5.5",
  permissionMode: "supervised",
  reasoningEffort: null,
  serviceTier: null,
  agentMode: "regular",
  profileId: null,
};

const EPIC_ID = "epic-1";
const ATTACH_CONTEXT = "Attach project context";
const FILED = [
  { taskId: EPIC_ID, title: "Task", addedAt: 1, startedByMainChat: false },
];

// Non-ASCII, so a byte-for-byte comparison also covers the encoding.
function filedProject(): Project {
  return projectFixture({
    description: "Déjà vu — café ☕",
    instructions: "Write in British English.",
    tasks: FILED,
  });
}

let windowSequence = 0;

beforeEach(() => {
  installFreshIndexedDb();
  windowSequence += 1;
  vi.stubGlobal("runnerHost", {
    windows: { windowId: `project-context-test-${windowSequence}` },
  });
  answers.harnesses = [harnessRow("traycer", {})];
  answers.providers = [providerRow("traycer", null)];
  answers.phone = false;
  answers.document = null;
  answers.editorHandle = null;
  // The mark the last case asked for is not this one's.
  useComposerDraftStore.setState({ drafts: {} });
  host.requestWithOptions.mockReset();
  host.requestWithOptions.mockResolvedValue({ ok: true });
  answers.client = {
    ...UNUSED_REQUESTER,
    getActiveHostId: () => "host-tab",
    requestWithOptions: host.requestWithOptions,
  };
  // The person's own computer: a file picked for it is uploaded as it attaches.
  const ownComputer = { ...sandboxHostEntry("host-tab", null), sandbox: null };
  installHostDirectoryRows([ownComputer]);
  // The computer takes file attachments.
  recordNegotiatedHostManifest("host-tab", {
    "drafts.putBlob": { major: 1, minor: 2 },
  });
  useProjectsStore.setState({ projects: [] });
});

afterEach(() => {
  cleanup();
  resetHostDirectoryRows();
  resetNegotiatedManifests();
  useProjectsStore.setState({ projects: [] });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mountComposer(): Promise<HTMLElement> {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider delayDuration={0}>
        <ChatComposer
          taskId="chat-project-context"
          supplyFiles={() => null}
          isActive
          sendDisabled={false}
          sendDisabledHint={null}
          sendDisabledNotice="toast"
          mentionRoots={[]}
          runWorkingDirectory={null}
          fallbackToGlobalMentionRoots={false}
          currentEpicId={EPIC_ID}
          viewTabId="tab-1"
          settingsSeed={SETTINGS}
          fallbackSettingsSeed={null}
          providerFallback={NO_PROVIDER_FALLBACK}
          onSubmitMessage={() => true}
          onSideChat={null}
          onSettingsChange={null}
          activeTurnStatus={null}
          steerCapable={false}
          steerProtocolSupported
          autoPermissionModeProtocolSupported={null}
          ultracodeProtocolSupported={false}
          getDraftBlobBridgeSupported={() => false}
          getActiveTurnForSteer={() => null}
          editingQueueItemId={null}
          onCancelQueueEdit={null}
          hasPendingApprovals={false}
          stopDisabled
          onStopTurn={null}
          workspaceControls={null}
          workspaceAvailability={{ status: "ready", disabledHint: null }}
          topSpacing="normal"
          topSlot={null}
          restingSandbox={null}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: "Attach" });
  await waitFor(() => expect(answers.editorHandle?.isReady()).toBe(true));
  return view.container;
}

describe("a chat composer's Attach project context", () => {
  it.each([
    { where: "an unfiled task", projects: [] },
    {
      where: "a task in a project with nothing to attach",
      projects: [projectFixture({ tasks: FILED })],
    },
  ])("is not offered for $where", async ({ projects }) => {
    useProjectsStore.setState({ projects });

    await mountComposer();

    expect(screen.queryByRole("button", { name: ATTACH_CONTEXT })).toBeNull();
  });

  it("is not offered on a phone viewport", async () => {
    answers.phone = true;
    useProjectsStore.setState({ projects: [filedProject()] });

    await mountComposer();

    expect(screen.queryByRole("button", { name: ATTACH_CONTEXT })).toBeNull();
  });

  it("attaches the project's context file and uploads it to the tab's host", async () => {
    const project = filedProject();
    const expected = buildProjectContextFile(project);
    if (expected === null) throw new Error("the project has a context file");
    useProjectsStore.setState({ projects: [project] });
    await mountComposer();

    fireEvent.click(screen.getByRole("button", { name: ATTACH_CONTEXT }));

    await waitFor(() =>
      expect(host.requestWithOptions).toHaveBeenCalledTimes(1),
    );
    const [method, request] = host.requestWithOptions.mock.calls[0];
    expect(method).toBe("drafts.putBlob");
    expect(request).toMatchObject({
      kind: "file",
      fileName: expected.fileName,
      mediaType: "text/markdown",
      bytesBase64: btoa(
        String.fromCharCode(...new TextEncoder().encode(expected.text)),
      ),
    });
    await waitFor(() =>
      expect(
        nodesOfType(answers.document, "fileAttachment").map(
          (node) => node.attrs?.fileName,
        ),
      ).toEqual([expected.fileName]),
    );
  });

  it("leaves Attach opening the file picker and attaching nothing by itself", async () => {
    useProjectsStore.setState({ projects: [filedProject()] });
    const container = await mountComposer();
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("the control has no file input");
    const click = vi.spyOn(input, "click").mockImplementation(() => undefined);

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    expect(click).toHaveBeenCalledTimes(1);
    expect(nodesOfType(answers.document, "fileAttachment")).toEqual([]);
    expect(host.requestWithOptions).not.toHaveBeenCalled();
  });
});

// The landing composer provides no project context.
describe("an Attach control with no project context provided", () => {
  it("offers Attach alone", () => {
    render(
      <TooltipProvider delayDuration={0}>
        <ComposerAttachImageButton
          onAttachImages={() => undefined}
          onAttachFiles={() => undefined}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole("button", { name: "Attach" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: ATTACH_CONTEXT })).toBeNull();
  });
});

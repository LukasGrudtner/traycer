/**
 * The Settings tab's "New task defaults", through the real group, pickers,
 * catalog queries and projects store. Only the computer's RPC transport and
 * folder reads are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hostBinding = vi.hoisted(() => ({
  current: null as { readonly hostClient: unknown } | null,
}));

vi.mock("@/lib/host/runtime", () => ({
  useHostBinding: () => hostBinding.current,
  useHostClient: () => hostBinding.current?.hostClient,
  useHostRuntimeClient: () => hostBinding.current?.hostClient,
}));
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "mock-local",
  useDerivedEffectiveHostId: () => "mock-local",
}));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => hostBinding.current?.hostClient ?? null,
}));
vi.mock("@/hooks/host/use-host-credential-refusal", () => ({
  useHostCredentialRefusal: () => null,
}));
vi.mock("@/hooks/host/use-addressable-host-id", () => ({
  useAddressableHostId: () => "mock-local",
}));
vi.mock("@/hooks/host/use-host-directory-list-query", () => {
  const useHostDirectoryList = () => ({ data: [] });
  return {
    useHostDirectoryList,
    useHostDirectoryListQuery: useHostDirectoryList,
  };
});
vi.mock("@/hooks/providers/use-providers-list-query", () => ({
  useProvidersList: () => ({
    data: { providers: [] },
    isPending: false,
    isError: false,
  }),
  useProvidersListForClient: () => ({
    data: { providers: [] },
    isPending: false,
    isError: false,
  }),
}));
vi.mock("@/stores/tabs/use-system-tab-modal", () => ({
  useSystemTabModalActions: () => ({
    openSettings: vi.fn(),
    openHistory: vi.fn(),
    close: vi.fn(),
    setSection: vi.fn(),
  }),
}));
vi.mock("@/components/settings/host-scope/use-host-options", async () => {
  const { hostOptionsFixture } =
    await import("@/components/settings/host-scope/host-scope-fixture");
  return { useHostOptions: () => hostOptionsFixture({ hosts: [] }) };
});
vi.mock("@/hooks/worktree/use-worktree-list-by-workspace-paths-query", () => ({
  useWorktreeListByWorkspacePathsForClient: () => ({
    data: {
      workspaces: [
        {
          workspacePath: "/work/app",
          isGitRepo: true,
          repoIdentifier: null,
          mainBranch: "development",
          worktrees: [
            {
              worktreePath: "/work/app",
              branch: "feature/checked-out",
              head: "abc123",
              isMain: true,
              isLocked: false,
            },
          ],
          scripts: null,
          repoBranchPrefix: { status: "absent" },
          resolvedAt: 1,
          presence: "present",
        },
      ],
    },
    isFetching: false,
  }),
}));

import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { VirtuosoMockContext } from "react-virtuoso";
import { HostClient } from "@traycer-clients/shared/host-client/host-client";
import { mockLocalHostEntry } from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import { MockHostMessenger } from "@traycer-clients/shared/host-client/mock/mock-host-messenger";
import { createRequestContextFixture } from "@traycer-clients/shared/test-fixtures/request-context";
import { ALL_PERMISSION_MODES } from "@traycer/protocol/persistence/epic/foundation";
import { SurfaceActivityProvider } from "@/components/home/composer/surface-activity-context";
import type { ProjectDraft } from "@/components/projects/project-draft";
import { ProjectSettingsTab } from "@/components/projects/project-settings-tab";
import { TooltipProvider } from "@/components/ui/tooltip";
import { hostRpcRegistry, type HostRpcRegistry } from "@/lib/host";
import { createHostQueryInvalidator } from "@/lib/host/query-invalidator";
import { hostRpcSchedulingPolicy } from "@/lib/host-rpc-policy/host-method-policy-table";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  projectFolderKey,
  type ProjectTaskDefaults,
} from "@/lib/projects/project-model";
import { createAppQueryClient } from "@/lib/query-client";
import { harnessRow } from "@/lib/sandboxes/__tests__/pending-send-fixtures";
import { useComposerHarnessMemoryStore } from "@/stores/composer/composer-harness-memory-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

const queryClients: QueryClient[] = [];

function storedDefaults(): ProjectTaskDefaults | null | undefined {
  return selectProject(useProjectsStore.getState(), "project-a")?.defaults;
}

/** A computer with Claude Code and one model that takes an effort. */
function computer() {
  const queryClient = createAppQueryClient();
  queryClients.push(queryClient);
  let requests = 0;
  const spine = new HostClient<HostRpcRegistry>({
    registry: hostRpcRegistry,
    schedulingPolicy: hostRpcSchedulingPolicy,
    invalidator: createHostQueryInvalidator(queryClient),
    findHostById: (hostId) =>
      hostId === mockLocalHostEntry.hostId ? mockLocalHostEntry : null,
    messenger: new MockHostMessenger<HostRpcRegistry>({
      registry: hostRpcRegistry,
      requestId: () => `req-${String(++requests)}`,
      handlers: {
        "agent.gui.listHarnesses": () => ({
          harnesses: [
            harnessRow("claude", {
              label: "Claude",
              supportedPermissionModes: [...ALL_PERMISSION_MODES],
            }),
          ],
        }),
        "agent.gui.listModels": (params) => ({
          harnessId: params.harnessId,
          models: [
            {
              harnessId: params.harnessId,
              slug: "opus-max",
              label: "Opus Max",
              description: null,
              contextWindow: null,
              maxOutputTokens: null,
              defaultReasoningEffort: "max",
              supportedReasoningEfforts: [
                { id: "max", label: "Max", description: null },
              ],
              defaultServiceTier: null,
              supportedServiceTiers: [],
              deprecationNotice: null,
              metadata: {},
            },
          ],
        }),
        "agent.gui.listCommands": (params) => ({
          harnessId: params.harnessId,
          commands: [],
        }),
      },
    }),
  });
  spine.setRequestContext(
    createRequestContextFixture({ origin: "renderer", bearerToken: "tok-1" }),
  );
  hostBinding.current = {
    hostClient: spine.createRequester(mockLocalHostEntry),
  };
  return queryClient;
}

function SettingsTab(): ReactNode {
  const project = useProjectsStore((state) =>
    selectProject(state, "project-a"),
  );
  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  return project === null ? null : (
    <ProjectSettingsTab
      project={project}
      draft={draft}
      onDraftChange={setDraft}
      leave={(action) => action()}
    />
  );
}

function renderSettings() {
  const queryClient = computer();
  render(
    <QueryClientProvider client={queryClient}>
      {/* jsdom gives the model list no height to draw rows in. */}
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 800, itemHeight: 40 }}
      >
        <SurfaceActivityProvider active>
          <TooltipProvider delayDuration={0}>
            <SettingsTab />
          </TooltipProvider>
        </SurfaceActivityProvider>
      </VirtuosoMockContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

function row(name: string) {
  return within(screen.getByRole("group", { name }));
}

beforeEach(() => {
  useComposerHarnessMemoryStore.getState().resetForTests();
  useProjectsStore.setState({
    projects: [
      projectFixture({
        folders: [
          {
            hostId: mockLocalHostEntry.hostId,
            workspacePath: "/work/app",
            name: "app",
            repo: null,
          },
        ],
      }),
    ],
  });
});

afterEach(() => {
  cleanup();
  for (const queryClient of queryClients.splice(0)) queryClient.clear();
  hostBinding.current = null;
  useProjectsStore.setState({ projects: [] });
  useComposerHarnessMemoryStore.getState().resetForTests();
});

describe("a project's new task defaults", () => {
  it("store the agent and model as they are chosen, until 'Reset all' clears them", async () => {
    const user = renderSettings();

    await user.click(
      row("Agent and model").getByRole("button", { name: "Last used" }),
    );
    await user.click(await screen.findByRole("tab", { name: /Claude/ }));
    await user.click(await screen.findByRole("option", { name: /Opus Max/ }));

    await waitFor(() => {
      expect(storedDefaults()).toMatchObject({
        harnessId: "claude",
        model: "opus-max",
        reasoningEffort: "max",
      });
    });
    // A project's pick is nobody's last used.
    expect(
      useComposerHarnessMemoryStore
        .getState()
        .resolveHarnessSwitch(mockLocalHostEntry.hostId, "claude").modelSlug,
    ).toBe("");

    await user.keyboard("{Escape}{Escape}");
    await user.click(screen.getByRole("button", { name: "Reset all" }));

    expect(storedDefaults()).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset all" })).toBeNull();
  });

  it("say a repository folder starts from the main branch until chosen", () => {
    renderSettings();

    expect(row("app").getByText("New worktree from development")).toBeDefined();
  });

  it("store a folder's worktree choice under the folder, naming the branch it starts from", async () => {
    const user = renderSettings();

    await user.click(row("app").getByRole("button", { name: "Choose" }));

    const key = projectFolderKey(mockLocalHostEntry.hostId, "/work/app");
    expect(storedDefaults()?.worktreeByFolderKey[key]).toMatchObject({
      kind: "worktree",
      branch: { type: "new", source: "development" },
    });
    expect(
      row("app").getByText(
        "New branch from development. Each new task gets its own branch name.",
      ),
    ).toBeDefined();
  });

  it("are saved without Save, and Discard leaves them", async () => {
    const user = renderSettings();

    await user.click(
      row("Permission mode").getByRole("button", { name: "Choose" }),
    );
    const chosen = useSettingsStore.getState().defaultPermission;
    expect(storedDefaults()?.permissionMode).toBe(chosen);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled,
    ).toBe(true);

    await user.type(screen.getByRole("textbox", { name: "Name" }), " renamed");
    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(storedDefaults()?.permissionMode).toBe(chosen);
    expect(selectProject(useProjectsStore.getState(), "project-a")?.name).toBe(
      "Project A",
    );
  });
});

describe("a project's main chat settings", () => {
  function automatic(): HTMLElement {
    return screen.getByRole("switch", { name: "Start tasks automatically" });
  }

  it("save the switch as it is made", async () => {
    const user = renderSettings();

    await user.click(automatic());

    expect(
      selectProject(useProjectsStore.getState(), "project-a")
        ?.startTasksAutomatically,
    ).toBe(false);
    expect(automatic().getAttribute("aria-checked")).toBe("false");
  });

  it("cannot be changed on an archived project", () => {
    useProjectsStore.setState({
      projects: [projectFixture({ archived: true })],
    });
    renderSettings();

    expect(automatic()).toHaveProperty("disabled", true);
  });

  it("say when and where the main chat was started, only while there is one", () => {
    renderSettings();
    expect(screen.queryByText(/^Started /)).toBeNull();

    act(() => {
      useProjectsStore.getState().setProjectMainChat({
        projectId: "project-a",
        mainChat: {
          taskId: "task-main",
          chatId: "chat-main",
          hostId: mockLocalHostEntry.hostId,
          startedAt: Date.UTC(2020, 2, 5, 12),
        },
        title: "Main chat",
        now: 2,
      });
    });

    expect(
      screen.getByText(
        "Started Mar 5, 2020 on This computer. Starting a new one keeps the old chat as an ordinary task.",
      ),
    ).toBeTruthy();
  });
});

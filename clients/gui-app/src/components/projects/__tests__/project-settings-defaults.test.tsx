/**
 * The Settings tab's "New task defaults", through the real group, pickers and
 * projects store. Only the computer's catalog and folder reads are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scene = vi.hoisted(() => ({
  providers: [] as ReadonlyArray<unknown>,
}));
const computerMock = vi.hoisted(() => ({
  client: null as object | null,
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
  useProvidersList: () => ({ data: { providers: scene.providers } }),
  useProvidersListForClient: (client: unknown) => ({
    data: client === null ? undefined : { providers: scene.providers },
  }),
}));
vi.mock("@/hooks/ui/use-mobile-viewport", () => ({
  useIsMobileViewport: () => false,
}));
vi.mock("@/stores/tabs/use-system-tab-modal", () => ({
  useSystemTabModalActions: () => ({ openSettings: vi.fn() }),
}));
vi.mock("@/lib/host/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/host/runtime")>()),
  useHostBinding: () => ({ hostClient: computerMock.client }),
  useHostClient: () => computerMock.client,
  useHostRuntimeClient: () => computerMock.client,
}));
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "mock-local",
  useDerivedEffectiveHostId: () => "mock-local",
}));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => computerMock.client,
}));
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
// Saving a file is the desktop's, and no part of this group.
vi.mock("@/hooks/projects/use-project-export-mutation", () => ({
  useProjectExport: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { VirtuosoMockContext } from "react-virtuoso";
import { mockLocalHostEntry } from "@traycer-clients/shared/host-client/mock/mock-host-directory";
import { resetNegotiatedManifests } from "@traycer-clients/shared/host-transport/negotiated-manifest-registry";
import type { ProjectDraft } from "@/components/projects/project-draft";
import { ProjectSettingsTab } from "@/components/projects/project-settings-tab";
import {
  legacyProfile,
  providerState,
} from "@/components/providers/__tests__/profile-pin-fixtures";
import { routingComputer } from "@/components/settings/model-routing/__tests__/routing-model-fixture";
import { TooltipProvider } from "@/components/ui/tooltip";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  projectFolderKey,
  type ProjectTaskDefaults,
} from "@/lib/projects/project-model";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";

const queryClients: QueryClient[] = [];

function storedDefaults(): ProjectTaskDefaults | null | undefined {
  return selectProject(useProjectsStore.getState(), "project-a")?.defaults;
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
  const computer = routingComputer({ merges: true, accountsPending: 0 });
  computerMock.client = computer.client;
  queryClients.push(computer.queryClient);
  render(
    <QueryClientProvider client={computer.queryClient}>
      {/* jsdom gives the model list no height to draw rows in. */}
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 800, itemHeight: 40 }}
      >
        <TooltipProvider delayDuration={0}>
          <SettingsTab />
        </TooltipProvider>
      </VirtuosoMockContext.Provider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

function row(name: string) {
  return within(screen.getByRole("group", { name }));
}

beforeEach(() => {
  scene.providers = [
    providerState({
      providerId: "claude-code",
      authStatus: "unauthenticated",
      profiles: [
        legacyProfile({
          profileId: "work",
          label: "Work account",
          kind: "managed",
          enabled: true,
          authStatus: "authenticated",
        }),
      ],
    }),
  ];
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
  resetNegotiatedManifests();
  useProjectsStore.setState({ projects: [] });
});

describe("a project's new task defaults", () => {
  it("store the agent and model as they are chosen, until 'Reset all' clears them", async () => {
    const user = renderSettings();

    await user.click(
      row("Agent and model").getByRole("button", { name: "Last used" }),
    );
    // The list opens on the first signed-in agent, which is Codex.
    await user.click(await screen.findByRole("tab", { name: /Claude/ }));
    await user.click(await screen.findByRole("option", { name: /Opus Max/ }));

    expect(storedDefaults()).toMatchObject({
      harnessId: "claude",
      model: "opus-max",
      reasoningEffort: "max",
    });

    await user.keyboard("{Escape}{Escape}");
    await user.click(screen.getByRole("button", { name: "Reset all" }));

    expect(storedDefaults()).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset all" })).toBeNull();
  });

  it("says a repository folder starts from the main branch until one is chosen", () => {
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

  it("saves the switch as it is made", async () => {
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

  it("says when and where the main chat was started, only while there is one", () => {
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

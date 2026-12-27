/**
 * A project's folder choice on a start page's draft, through the real folder
 * picker and its real staging, memory and project stores. Only the host is
 * faked.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  WorktreeFolderIntent,
  WorktreeWorkspaceSummaryV15,
} from "@traycer/protocol/host/worktree-schemas";
import { LandingDraftKeyContext } from "@/components/home/composer/landing-draft-key-context";
import { TooltipProvider } from "@/components/ui/tooltip";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import { projectFolderKey } from "@/lib/projects/project-model";
import type { ResolvedFolder } from "@/lib/workspace/resolved-folder";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
} from "@/stores/home/landing-draft-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";
import { useSelectionAuthorityStore } from "@/stores/host/selection-authority-store";
import { useSettingsStore } from "@/stores/settings/settings-store";
import { useWorkspaceFoldersStore } from "@/stores/workspace/workspace-folders-store";
import { useWorktreeIntentMemoryStore } from "@/stores/worktree/worktree-intent-memory-store";
import {
  readStagedWorktreeIntent,
  useWorktreeIntentStagingStore,
} from "@/stores/worktree/worktree-intent-staging-store";
import { ActiveHostWorkspaceControls } from "../host-workspace-selector";

const HOST_ID = "host-test";
const WORKSPACE_PATH = "/workspace/app";
const REPO = { owner: "acme", repo: "app" };
const OTHER_PATH = "/workspace/other";
const OTHER_REPO = { owner: "acme", repo: "other" };

const host = vi.hoisted(() => ({
  folders: [] as ReadonlyArray<ResolvedFolder>,
  client: {
    getActiveHost: () => ({
      hostId: "host-test",
      label: "Test host",
      kind: "local" as const,
      websocketUrl: "ws://127.0.0.1:0",
      version: "0.0.0-test",
      transportDialability: "dialable" as const,
    }),
    getActiveHostId: () => "host-test",
    getRequestContextUserId: () => "user-test",
    request: () => Promise.reject(new Error("unexpected direct request()")),
    onChange: () => () => undefined,
  },
  /** One array, so the picker sees the same branch read on every render. */
  branchReads: [
    {
      data: {
        branches: [{ name: "release", isCurrent: false, isRemoteOnly: false }],
      },
    },
  ],
  noReads: [] as ReadonlyArray<never>,
}));

const SUMMARY: WorktreeWorkspaceSummaryV15 = {
  workspacePath: WORKSPACE_PATH,
  isGitRepo: true,
  repoIdentifier: REPO,
  mainBranch: "development",
  worktrees: [
    {
      worktreePath: WORKSPACE_PATH,
      branch: "development",
      head: null,
      isMain: true,
      isLocked: false,
    },
  ],
  scripts: null,
  repoBranchPrefix: { status: "absent" },
  resolvedAt: 1,
  presence: "present",
};

const OTHER_SUMMARY: WorktreeWorkspaceSummaryV15 = {
  ...SUMMARY,
  workspacePath: OTHER_PATH,
  repoIdentifier: OTHER_REPO,
  worktrees: [
    {
      worktreePath: OTHER_PATH,
      branch: "feature/checked-out",
      head: null,
      isMain: true,
      isLocked: false,
    },
  ],
};

vi.mock("@/hooks/auth/use-auth-user-query", () => ({
  useAuthUser: () => ({ data: null }),
}));
vi.mock("@/hooks/sandboxes/use-sandbox-catalogue-query", () => ({
  useSandboxCatalogue: () => ({ data: undefined }),
}));
vi.mock("@/hooks/sandboxes/use-sandbox-defaults", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/hooks/sandboxes/use-sandbox-defaults")
  >()),
  useSandboxDefaultsLookup: () => () => null,
}));
vi.mock("@/hooks/host/use-addressable-host-id", () => ({
  useAddressableHostId: () => "host-test",
}));
vi.mock("@/hooks/host/use-effective-host-id", () => ({
  useEffectiveHostId: () => "host-test",
  useDerivedEffectiveHostId: () => "host-test",
}));
vi.mock("@/hooks/host/use-host-client-for-host-id", () => ({
  useHostClientForHostId: () => host.client,
}));
vi.mock("@/hooks/host/use-host-directory-list-query", () => ({
  useHostDirectoryList: () => ({ data: [host.client.getActiveHost()] }),
}));
vi.mock("@/components/settings/host-scope/use-host-options", async () => {
  const { hostOptionsFixture, hostScopeOptionFixture } =
    await import("@/components/settings/host-scope/host-scope-fixture");
  return {
    useHostOptions: () =>
      hostOptionsFixture({
        hosts: [
          hostScopeOptionFixture({ hostId: "host-test", name: "Test host" }),
        ],
      }),
  };
});
vi.mock("@/hooks/workspace/use-resolved-workspace-folders-query", () => ({
  useResolvedWorkspaceFolders: () => ({ folders: host.folders }),
}));
vi.mock("@/hooks/worktree/use-worktree-list-by-workspace-paths-query", () => ({
  useWorktreeListByWorkspacePaths: () => ({
    data: { workspaces: [SUMMARY, OTHER_SUMMARY] },
    isFetching: false,
  }),
  useWorktreeListByWorkspacePathsForClient: () => ({
    data: { workspaces: [SUMMARY, OTHER_SUMMARY] },
    isFetching: false,
    isPending: false,
    isLoading: false,
  }),
  worktreeListByWorkspacePathsParams: (workspacePaths: readonly string[]) => ({
    workspacePaths: [...workspacePaths],
    scriptRefs: [],
    forceRefresh: false,
  }),
}));
vi.mock("@/hooks/host/use-host-queries", () => ({
  useHostQueries: (input: {
    readonly requests: ReadonlyArray<{ readonly method: string }>;
  }) =>
    input.requests.some((request) => request.method === "worktree.listBranches")
      ? host.branchReads
      : host.noReads,
}));
vi.mock("@/hooks/workspace/use-workspace-folder-actions", () => ({
  preparedWorkspaceFolderToWorkspaceFolderInfo: (folder: {
    readonly workspacePath: string;
    readonly workspaceName: string;
    readonly repoIdentifier: unknown;
  }) => ({
    path: folder.workspacePath,
    name: folder.workspaceName,
    repoIdentifier: folder.repoIdentifier,
  }),
  useWorkspaceFolderActions: () => ({
    pickAndPrepareFolders: () => Promise.resolve(null),
  }),
  useWorkspaceFolderActionsForClient: () => ({
    pickAndPrepareFolders: () => Promise.resolve(null),
  }),
}));
vi.mock("@/hooks/host/use-host-query", () => ({
  useHostQuery: () => ({
    data: undefined,
    isSuccess: true,
    isError: false,
    isFetching: false,
  }),
  useHostMutation: () => ({
    mutate: vi.fn(),
    mutateAsync: () => Promise.resolve({ workspaces: [] }),
    isPending: false,
  }),
}));
vi.mock("@/hooks/worktree/use-worktree-set-repo-scripts-mutation", () => ({
  useWorktreeSetRepoScriptsFor: () => ({
    mutate: vi.fn(),
    mutateAsync: () => Promise.resolve(),
    isPending: false,
  }),
}));
vi.mock(
  "@/hooks/worktree/use-worktree-set-repo-branch-prefix-mutation",
  () => ({
    useWorktreeSetRepoBranchPrefixFor: () => ({
      mutate: vi.fn(),
      isPending: false,
    }),
  }),
);
vi.mock("@/hooks/host/use-host-supports-method", () => ({
  useHostMethodSchemaVersion: () => null,
  useHostSupportsMethod: () => true,
}));

/** A new branch off `release`, stored under a name an earlier task used. */
const PROJECT_CHOICE: WorktreeFolderIntent = {
  kind: "worktree",
  scripts: null,
  workspacePath: WORKSPACE_PATH,
  repoIdentifier: REPO,
  isPrimary: false,
  branch: {
    type: "new",
    name: "traycer/used-before",
    source: "release",
    carryUncommittedChanges: false,
    collision: "random",
    retryIdentity: "used-before",
  },
};

const REMEMBERED: WorktreeFolderIntent = {
  kind: "local",
  workspacePath: WORKSPACE_PATH,
  repoIdentifier: REPO,
  isPrimary: false,
};

beforeEach(() => {
  host.folders = [
    {
      kind: "resolved",
      path: WORKSPACE_PATH,
      name: "app",
      repoIdentifier: REPO,
    },
  ];
  // The computer the draft is made on, with no folders remembered for it.
  useSelectionAuthorityStore.setState({
    attached: true,
    effectiveHostId: HOST_ID,
  });
  useWorkspaceFoldersStore.setState({ byHost: {} });
  useWorktreeIntentStagingStore.getState().resetForTests();
  useWorktreeIntentMemoryStore.getState().resetForTests();
  useSettingsStore.setState({ worktreeBranchPrefix: "traycer/" });
  useProjectsStore.setState({
    projects: [
      projectFixture({
        folders: [
          {
            hostId: HOST_ID,
            workspacePath: WORKSPACE_PATH,
            name: "app",
            repo: REPO,
          },
        ],
        defaults: {
          harnessId: null,
          model: null,
          reasoningEffort: null,
          permissionMode: null,
          worktreeByFolderKey: {
            [projectFolderKey(HOST_ID, WORKSPACE_PATH)]: PROJECT_CHOICE,
          },
        },
      }),
    ],
  });
});

afterEach(() => {
  cleanup();
  useProjectsStore.setState({ projects: [] });
  useSelectionAuthorityStore.setState({
    attached: false,
    effectiveHostId: null,
  });
});

function renderPicker(draftId: string): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <LandingDraftKeyContext value={draftId}>
          <ActiveHostWorkspaceControls
            sandboxStaging={null}
            disabled={false}
            stagingKey={{ surface: "landing", hostId: HOST_ID, draftId }}
            workspaceSeed={null}
            seedIntent={null}
            seedIntentOverride={null}
            layout="inline"
            hostScope={{ kind: "active" }}
          />
        </LandingDraftKeyContext>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function stagedFor(
  draftId: string,
  workspacePath: string,
): WorktreeFolderIntent | undefined {
  return readStagedWorktreeIntent({
    surface: "landing",
    hostId: HOST_ID,
    draftId,
  })?.entries.find((entry) => entry.workspacePath === workspacePath);
}

function draftFolders(draftId: string): ReadonlyArray<string> | undefined {
  return useLandingDraftStore
    .getState()
    .drafts.find((draft) => draft.id === draftId)?.workspace.folders;
}

describe("a project's folder default on a new task", () => {
  it("comes with the folder on a pick, outranks the remembered choice, names a fresh branch off the project's source, and leaves the memory alone", async () => {
    useWorktreeIntentMemoryStore
      .getState()
      .setFolderIntent(HOST_ID, REMEMBERED, 1);
    const draftId = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(draftId, "project-a");
    expect(draftFolders(draftId)).toEqual([WORKSPACE_PATH]);

    renderPicker(draftId);

    await waitFor(() => {
      expect(stagedFor(draftId, WORKSPACE_PATH)).toBeDefined();
    });
    const entry = stagedFor(draftId, WORKSPACE_PATH);
    if (entry?.kind !== "worktree" || entry.branch.type !== "new") {
      throw new Error("expected a new-branch worktree");
    }
    expect(entry.branch.source).toBe("release");
    expect(entry.branch.name).not.toBe("traycer/used-before");
    expect(entry.branch.name.startsWith("traycer/")).toBe(true);
    if (entry.branch.collision !== "random") {
      throw new Error("expected a randomised branch name");
    }
    expect(entry.branch.retryIdentity).not.toBe("used-before");
    expect(
      useWorktreeIntentMemoryStore
        .getState()
        .getFolderIntent(HOST_ID, WORKSPACE_PATH),
    ).toEqual(REMEMBERED);
  });

  it("is swapped for the next project's, with its default, when the folders were not touched", async () => {
    const otherChoice: WorktreeFolderIntent = {
      kind: "local",
      workspacePath: OTHER_PATH,
      repoIdentifier: OTHER_REPO,
      isPrimary: false,
    };
    useProjectsStore.setState({
      projects: [
        ...useProjectsStore.getState().projects,
        projectFixture({
          id: "project-b",
          name: "Project B",
          folders: [
            {
              hostId: HOST_ID,
              workspacePath: OTHER_PATH,
              name: "other",
              repo: OTHER_REPO,
            },
          ],
          defaults: {
            harnessId: null,
            model: null,
            reasoningEffort: null,
            permissionMode: null,
            worktreeByFolderKey: {
              [projectFolderKey(HOST_ID, OTHER_PATH)]: otherChoice,
            },
          },
        }),
      ],
    });
    const draftId = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(draftId, "project-a");
    renderPicker(draftId);
    await waitFor(() => {
      expect(stagedFor(draftId, WORKSPACE_PATH)).toBeDefined();
    });

    act(() => {
      // What the host resolves for the folders the draft is about to hold.
      host.folders = [
        {
          kind: "resolved",
          path: OTHER_PATH,
          name: "other",
          repoIdentifier: OTHER_REPO,
        },
      ];
      setLandingDraftProject(draftId, "project-b");
    });

    expect(draftFolders(draftId)).toEqual([OTHER_PATH]);
    // Without the project's choice a git folder would start on a new branch.
    await waitFor(() => {
      expect(stagedFor(draftId, OTHER_PATH)).toMatchObject({ kind: "local" });
    });
    expect(stagedFor(draftId, WORKSPACE_PATH)).toBeUndefined();
  });

  it("is a new worktree from the main branch where the project's settings say nothing", async () => {
    host.folders = [
      {
        kind: "resolved",
        path: OTHER_PATH,
        name: "other",
        repoIdentifier: OTHER_REPO,
      },
    ];
    useProjectsStore.setState({
      projects: [
        projectFixture({
          folders: [
            {
              hostId: HOST_ID,
              workspacePath: OTHER_PATH,
              name: "other",
              repo: OTHER_REPO,
            },
          ],
        }),
      ],
    });
    useWorktreeIntentMemoryStore.getState().setFolderIntent(
      HOST_ID,
      {
        kind: "local",
        workspacePath: OTHER_PATH,
        repoIdentifier: OTHER_REPO,
        isPrimary: false,
      },
      1,
    );
    const draftId = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(draftId, "project-a");

    renderPicker(draftId);

    await waitFor(() => {
      expect(stagedFor(draftId, OTHER_PATH)).toMatchObject({
        kind: "worktree",
        branch: { type: "new", source: "development" },
      });
    });
  });

  it("is a new worktree from the main branch where the saved branch was deleted", async () => {
    host.folders = [
      {
        kind: "resolved",
        path: OTHER_PATH,
        name: "other",
        repoIdentifier: OTHER_REPO,
      },
    ];
    useProjectsStore.setState({
      projects: [
        projectFixture({
          folders: [
            {
              hostId: HOST_ID,
              workspacePath: OTHER_PATH,
              name: "other",
              repo: OTHER_REPO,
            },
          ],
          defaults: {
            harnessId: null,
            model: null,
            reasoningEffort: null,
            permissionMode: null,
            worktreeByFolderKey: {
              [projectFolderKey(HOST_ID, OTHER_PATH)]: {
                kind: "worktree",
                scripts: null,
                workspacePath: OTHER_PATH,
                repoIdentifier: OTHER_REPO,
                isPrimary: false,
                branch: { type: "existing", name: "deleted" },
              },
            },
          },
        }),
      ],
    });
    useWorktreeIntentMemoryStore.getState().setFolderIntent(
      HOST_ID,
      {
        kind: "local",
        workspacePath: OTHER_PATH,
        repoIdentifier: OTHER_REPO,
        isPrimary: false,
      },
      1,
    );
    const draftId = useLandingDraftStore.getState().createDraft(null);
    setLandingDraftProject(draftId, "project-a");

    renderPicker(draftId);

    await waitFor(() => {
      expect(stagedFor(draftId, OTHER_PATH)).toMatchObject({
        kind: "worktree",
        branch: { type: "new", source: "development" },
      });
    });
  });

  it.each([
    { picked: "Local", shown: "worktree" },
    { picked: "New worktree", shown: "local" },
    // Picking the mode already shown is a choice too.
    { picked: "Local", shown: "local" },
    { picked: "New worktree", shown: "worktree" },
  ])(
    "leaves the folder on $picked, picked over $shown before the project",
    async ({ picked, shown }) => {
      // A project whose default is the other one.
      const other: WorktreeFolderIntent =
        picked === "Local" ? PROJECT_CHOICE : REMEMBERED;
      const [project] = useProjectsStore.getState().projects;
      useProjectsStore.setState({
        projects: [
          {
            ...project,
            defaults: {
              harnessId: null,
              model: null,
              reasoningEffort: null,
              permissionMode: null,
              worktreeByFolderKey: {
                [projectFolderKey(HOST_ID, WORKSPACE_PATH)]: other,
              },
            },
          },
        ],
      });
      const draftId = useLandingDraftStore.getState().createDraft(null);
      useLandingDraftStore.getState().addDraftResolvedFolders(draftId, [
        {
          hostId: HOST_ID,
          path: WORKSPACE_PATH,
          name: "app",
          repoIdentifier: REPO,
        },
      ]);
      if (shown === "local") {
        useWorktreeIntentMemoryStore
          .getState()
          .setFolderIntent(HOST_ID, REMEMBERED, 1);
      }
      renderPicker(draftId);
      await waitFor(() => {
        expect(stagedFor(draftId, WORKSPACE_PATH)?.kind).toBe(shown);
      });
      fireEvent.click(screen.getByTestId("workspace-summary-trigger"));
      fireEvent.pointerDown(
        await screen.findByLabelText("Choose run location"),
        { button: 0, ctrlKey: false },
      );
      fireEvent.click(
        await screen.findByRole("menuitem", { name: new RegExp(picked) }),
      );
      const kind = picked === "Local" ? "local" : "worktree";
      await waitFor(() => {
        expect(stagedFor(draftId, WORKSPACE_PATH)?.kind).toBe(kind);
      });

      act(() => {
        setLandingDraftProject(draftId, "project-a");
      });

      await waitFor(() => {
        expect(stagedFor(draftId, WORKSPACE_PATH)?.kind).toBe(kind);
      });
      expect(
        landingDraftProjectBinding(useLandingDraftStore.getState(), draftId)
          ?.picked.folders,
      ).toEqual([projectFolderKey(HOST_ID, WORKSPACE_PATH)]);
    },
  );
});

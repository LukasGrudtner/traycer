/**
 * The worktree choices a project draft sends for a folder the picker has not
 * chosen for yet, from the computer's cached folder summaries.
 */
import { afterEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { WorktreeWorkspaceSummaryV15 } from "@traycer/protocol/host/worktree-schemas";
import type { HostRpcRegistry } from "@/lib/host";
import { projectFixture } from "@/lib/projects/__tests__/project-fixtures";
import {
  projectFolderKey,
  type ProjectTaskDefaults,
} from "@/lib/projects/project-model";
import { hostQueryKeys } from "@/lib/query-keys";
import { readCachedDefaultWorktreeIntent } from "@/lib/worktree/cached-default-worktree-intent";
import { useLandingDraftStore } from "@/stores/home/landing-draft-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

const HOST_ID = "host-a";
const PATH = "/work/app";

const SUMMARY: WorktreeWorkspaceSummaryV15 = {
  workspacePath: PATH,
  isGitRepo: true,
  repoIdentifier: null,
  mainBranch: "development",
  worktrees: [
    {
      worktreePath: PATH,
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
};

/** A saved choice to reuse a worktree the computer no longer has. */
const GONE_WORKTREE: ProjectTaskDefaults = {
  harnessId: null,
  model: null,
  reasoningEffort: null,
  permissionMode: null,
  worktreeByFolderKey: {
    [projectFolderKey(HOST_ID, PATH)]: {
      kind: "import",
      workspacePath: PATH,
      repoIdentifier: null,
      isPrimary: true,
      worktreePath: "/trees/gone",
    },
  },
};

afterEach(() => {
  useProjectsStore.setState({ projects: [] });
  useLandingDraftStore.setState(useLandingDraftStore.getInitialState(), true);
});

describe("a project folder sent before the picker chose for it", () => {
  it.each([
    { saved: "no choice", defaults: null },
    { saved: "a worktree that is gone", defaults: GONE_WORKTREE },
  ])(
    "starts in a new worktree from the main branch with $saved saved",
    ({ defaults }) => {
      useProjectsStore.setState({
        projects: [
          projectFixture({
            folders: [
              {
                hostId: HOST_ID,
                workspacePath: PATH,
                name: "app",
                repo: null,
              },
            ],
            defaults,
          }),
        ],
      });
      const draftId = useLandingDraftStore.getState().createDraft(null);
      setLandingDraftProject(draftId, "project-a");
      const queryClient = new QueryClient();
      queryClient.setQueryData(
        hostQueryKeys.method<HostRpcRegistry, "worktree.listByWorkspacePaths">(
          HOST_ID,
          "worktree.listByWorkspacePaths",
          { workspacePaths: [PATH], scriptRefs: [], forceRefresh: false },
        ),
        { workspaces: [SUMMARY] },
      );

      const intent = readCachedDefaultWorktreeIntent(
        queryClient,
        HOST_ID,
        { folders: [PATH], folderInfoByPath: {}, primaryPath: PATH },
        draftId,
      );

      expect(intent?.entries).toMatchObject([
        {
          kind: "worktree",
          workspacePath: PATH,
          branch: { type: "new", source: "development" },
        },
      ]);
    },
  );
});

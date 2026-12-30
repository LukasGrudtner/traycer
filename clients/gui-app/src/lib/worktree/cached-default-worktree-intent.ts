import type { QueryClient } from "@tanstack/react-query";
import type {
  WorktreeIntent,
  WorktreeWorkspaceSummaryV14,
} from "@traycer/protocol/host/worktree-schemas";
import type { HostRpcRegistry } from "@/lib/host";
import { hostQueryKeys } from "@/lib/query-keys";
import {
  landingDraftProjectBinding,
  useLandingDraftStore,
  type LandingDraftWorkspaceSnapshot,
} from "@/stores/home/landing-draft-store";
import { projectFolderChoices } from "@/lib/projects/project-folder-choice";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { useSettingsStore } from "@/stores/settings/settings-store";
import { resolvePrimaryPath } from "./resolve-primary-path";
import { buildDefaultBranchByPath } from "./default-branch-name";
import {
  defaultFolderIntent,
  mainCheckoutBranch,
  mainCheckoutHasCommit,
  resolveProjectFolderIntent,
  type SeedFolderContext,
} from "./worktree-intent-seeding";

/** This host's cached folder summaries for `workspace`, by folder. */
function cachedSummariesByPath(
  queryClient: QueryClient,
  hostId: string | null,
  workspace: LandingDraftWorkspaceSnapshot,
): ReadonlyMap<string, WorktreeWorkspaceSummaryV14> {
  const response = queryClient.getQueryData<{
    readonly workspaces: ReadonlyArray<WorktreeWorkspaceSummaryV14>;
  }>(
    hostQueryKeys.method<HostRpcRegistry, "worktree.listByWorkspacePaths">(
      hostId,
      "worktree.listByWorkspacePaths",
      {
        workspacePaths: [...workspace.folders],
        scriptRefs: [],
        forceRefresh: false,
      },
    ),
  );
  return new Map(
    response?.workspaces.map((summary) => [summary.workspacePath, summary]) ??
      [],
  );
}

/**
 * Whether every folder's cached summary has resolved: only then does a null
 * {@link readCachedDefaultWorktreeIntent} mean folders with no fork source
 * rather than a git folder's default not read yet.
 */
export function cachedFolderSummariesSettled(
  queryClient: QueryClient,
  hostId: string | null,
  workspace: LandingDraftWorkspaceSnapshot,
): boolean {
  const summariesByPath = cachedSummariesByPath(queryClient, hostId, workspace);
  return workspace.folders.every(
    (workspacePath) =>
      (summariesByPath.get(workspacePath)?.resolvedAt ?? null) !== null,
  );
}

/**
 * The worktree choices for the folders the picker has yet to stage, from this
 * host's cached summaries: what the draft's project says, or else a new
 * worktree off the working tree.
 */
export function readCachedDefaultWorktreeIntent(
  queryClient: QueryClient,
  hostId: string | null,
  workspace: LandingDraftWorkspaceSnapshot,
  draftId: string | null,
): WorktreeIntent | null {
  const summariesByPath = cachedSummariesByPath(queryClient, hostId, workspace);
  const summaries = workspace.folders.flatMap((workspacePath) => {
    const summary = summariesByPath.get(workspacePath);
    return summary === undefined ||
      summary.resolvedAt === null ||
      !summary.isGitRepo
      ? []
      : [summary];
  });
  if (summaries.length === 0) return null;

  const binding = landingDraftProjectBinding(
    useLandingDraftStore.getState(),
    draftId,
  );
  const projectId = binding?.projectId ?? null;
  const project =
    projectId === null
      ? null
      : selectProject(useProjectsStore.getState(), projectId);
  const defaultBranchByPath = buildDefaultBranchByPath(
    summaries,
    summaries.length > 1,
    useSettingsStore.getState().worktreeBranchPrefix,
  );
  const primaryPath = resolvePrimaryPath(
    workspace.folders,
    workspace.primaryPath,
  );
  const entries = summaries.flatMap((summary) => {
    const currentBranch = mainCheckoutBranch(summary);
    const hasCommit = mainCheckoutHasCommit(summary);
    const folder: SeedFolderContext = {
      workspacePath: summary.workspacePath,
      repoIdentifier: summary.repoIdentifier,
      isPrimary: summary.workspacePath === primaryPath,
      isGitRepo: true,
      hasCommit,
      currentBranch,
      defaultNewBranchName: defaultBranchByPath[summary.workspacePath].name,
      summary,
    };
    // No branch list here: a choice that needs one falls to the default.
    const chosen = resolveProjectFolderIntent({
      choices: projectFolderChoices({
        project,
        pickedFolders: binding?.picked.folders ?? [],
        hostId,
        summary,
      }),
      branches: null,
      folder,
    });
    if (chosen !== null) return [chosen];
    // A detached HEAD or a branch with no commit has no fork source: no default.
    return currentBranch === null || !hasCommit
      ? []
      : [defaultFolderIntent(folder)];
  });
  return entries.length === 0 ? null : { entries };
}

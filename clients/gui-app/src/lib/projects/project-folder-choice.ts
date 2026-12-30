import type {
  WorktreeFolderIntent,
  WorktreeWorkspaceSummary,
} from "@traycer/protocol/host/worktree-schemas";
import { projectFolderKey, type Project } from "@/lib/projects/project-model";
import {
  defaultFolderIntent,
  mainCheckoutHasCommit,
} from "@/lib/worktree/worktree-intent-seeding";

/**
 * The branch a new worktree starts from where none is chosen: the repository's
 * main branch, or the checked-out one where it has none.
 */
export function newWorktreeSource(
  summary: Pick<WorktreeWorkspaceSummary, "mainBranch" | "worktrees">,
): string | null {
  return (
    summary.mainBranch ??
    summary.worktrees.find((worktree) => worktree.isMain)?.branch ??
    null
  );
}

/**
 * How a task in `project` starts in one of its folders, best first: as the
 * project's settings say, then in a new worktree from the repository's main
 * branch, which stands in where the saved choice no longer works. Empty where
 * the project says nothing of the folder: it is not the project's, not a
 * repository with a commit, or its mode was picked in this draft.
 */
export function projectFolderChoices(input: {
  readonly project: Project | null;
  /** `projectFolderKey`s of the folders whose mode the person picked. */
  readonly pickedFolders: ReadonlyArray<string>;
  readonly hostId: string | null;
  readonly summary: Pick<
    WorktreeWorkspaceSummary,
    | "workspacePath"
    | "isGitRepo"
    | "repoIdentifier"
    | "mainBranch"
    | "worktrees"
  >;
}): ReadonlyArray<WorktreeFolderIntent> {
  const { project, pickedFolders, hostId, summary } = input;
  if (project === null || hostId === null) return [];
  const { workspacePath } = summary;
  const key = projectFolderKey(hostId, workspacePath);
  if (pickedFolders.includes(key)) return [];
  const saved = project.defaults?.worktreeByFolderKey;
  const chosen =
    saved !== undefined && Object.hasOwn(saved, key) ? [saved[key]] : [];
  const projectsOwn = project.folders.some(
    (folder) =>
      folder.hostId === hostId && folder.workspacePath === workspacePath,
  );
  if (!projectsOwn) return chosen;
  const fromMain = mainBranchWorktree(summary);
  return fromMain === null ? chosen : [...chosen, fromMain];
}

/** `null` where the folder is not a repository with a commit to start from. */
function mainBranchWorktree(
  summary: Parameters<typeof projectFolderChoices>[0]["summary"],
): WorktreeFolderIntent | null {
  const { workspacePath, repoIdentifier, isGitRepo } = summary;
  const source = newWorktreeSource(summary);
  const hasCommit = mainCheckoutHasCommit(summary);
  if (!isGitRepo || !hasCommit || source === null) return null;
  return defaultFolderIntent({
    workspacePath,
    repoIdentifier,
    isPrimary: false,
    isGitRepo,
    hasCommit,
    currentBranch: source,
    // Seeding names each task's branch afresh.
    defaultNewBranchName: "",
  });
}

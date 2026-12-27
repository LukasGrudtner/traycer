/**
 * The folders a task started from code works in: each Git folder in a new
 * worktree of its own, never the person's checkout.
 */
import type { HostClient } from "@traycer-clients/shared/host-client/host-client";
import type {
  WorktreeFolderIntent,
  WorktreeIntent,
  WorktreeWorkspaceSummaryV14,
} from "@traycer/protocol/host/worktree-schemas";
import { v5 as uuidv5 } from "uuid";

import type { HostRpcRegistry } from "@/lib/host";
import { newWorktreeSource } from "@/lib/projects/project-folder-choice";
import {
  projectFolderKey,
  type Project,
  type ProjectFolder,
} from "@/lib/projects/project-model";
import { buildDefaultBranchByPath } from "@/lib/worktree/default-branch-name";
import { isWorktreeBranchName } from "@/lib/worktree/worktree-branch-prefix-validation";
import {
  mainCheckoutBranch,
  mainCheckoutHasCommit,
} from "@/lib/worktree/worktree-intent-seeding";
import { useSettingsStore } from "@/stores/settings/settings-store";
import type { WorkspaceFolderInfo } from "@/stores/workspace/workspace-folders-store";

const RETRY_IDENTITY_NAMESPACE = "0b0f6a0e-6f43-4f7b-9a57-3c5b8f0a9d21";

type TaskStartFolders =
  | {
      readonly kind: "ready";
      /** Primary first. */
      readonly folders: ReadonlyArray<WorkspaceFolderInfo>;
      /** `null` with no folders. */
      readonly worktreeIntent: WorktreeIntent | null;
      /** The new branch asked for in each Git folder. */
      readonly branchByPath: Readonly<Record<string, string>>;
    }
  | { readonly kind: "failed"; readonly reason: string };

interface ResolvedFolder {
  readonly folder: ProjectFolder;
  readonly summary: WorktreeWorkspaceSummaryV14;
}

interface SourceInput extends ResolvedFolder {
  readonly client: HostClient<HostRpcRegistry>;
  readonly computer: string;
  readonly project: Project;
}

interface Failed {
  readonly kind: "failed";
  readonly reason: string;
}

export async function taskStartFolders(input: {
  readonly client: HostClient<HostRpcRegistry>;
  readonly project: Project;
  /** The computer the task is created on. */
  readonly hostId: string;
  readonly computer: string;
  /** Only these, by folder or repository name; none named means all. */
  readonly folderNames: ReadonlyArray<string>;
  /** The branch asked for, used where it can name one. */
  readonly branch: string | null;
  /** Branches an earlier attempt of this request asked for, by path. */
  readonly earlierBranchByPath: Readonly<Record<string, string>>;
  readonly requestId: string;
}): Promise<TaskStartFolders> {
  const { project, hostId, computer } = input;
  const chosen = chosenFolders(project, hostId, computer, input.folderNames);
  if (chosen.kind === "failed") return chosen;
  if (chosen.folders.length === 0) {
    return {
      kind: "ready",
      folders: [],
      worktreeIntent: null,
      branchByPath: {},
    };
  }
  const read = await readFolders(input.client, computer, chosen.folders);
  if (read.kind === "failed") return read;
  const { resolved } = read;
  const gitSummaries = resolved.flatMap(({ summary }) =>
    summary.isGitRepo ? [summary] : [],
  );
  const generated = buildDefaultBranchByPath(
    gitSummaries,
    gitSummaries.length > 1,
    useSettingsStore.getState().worktreeBranchPrefix,
  );
  const asked =
    input.branch !== null && isWorktreeBranchName(input.branch)
      ? input.branch
      : null;
  const entries: WorktreeFolderIntent[] = [];
  const branchByPath: Record<string, string> = {};
  for (const [index, { folder, summary }] of resolved.entries()) {
    const path = folder.workspacePath;
    const base = {
      workspacePath: path,
      repoIdentifier: summary.repoIdentifier,
      isPrimary: index === 0,
    };
    if (!summary.isGitRepo) {
      entries.push({ kind: "local", ...base });
      continue;
    }
    const start = await sourceBranch({
      client: input.client,
      computer,
      project,
      folder,
      summary,
    });
    if (start.kind === "failed") return start;
    const name =
      asked ??
      (Object.hasOwn(input.earlierBranchByPath, path)
        ? input.earlierBranchByPath[path]
        : generated[path].name);
    branchByPath[path] = name;
    entries.push({
      kind: "worktree",
      scripts: null,
      ...base,
      branch: {
        type: "new",
        name,
        source: start.source,
        carryUncommittedChanges: false,
        // A taken name gets a suffix; no existing branch is touched.
        collision: "random",
        // The same for every attempt, so the host knows its own checkout.
        retryIdentity: uuidv5(
          `${input.requestId}:${path}`,
          RETRY_IDENTITY_NAMESPACE,
        ),
      },
    });
  }
  return {
    kind: "ready",
    folders: resolved.map(({ folder, summary }) => ({
      path: folder.workspacePath,
      name: folder.name,
      repoIdentifier: summary.repoIdentifier,
      hostId,
    })),
    worktreeIntent: { entries },
    branchByPath,
  };
}

/** What the computer says each folder is now. */
async function readFolders(
  client: HostClient<HostRpcRegistry>,
  computer: string,
  folders: ReadonlyArray<ProjectFolder>,
): Promise<
  | {
      readonly kind: "read";
      readonly resolved: ReadonlyArray<ResolvedFolder>;
    }
  | Failed
> {
  // A forced read: what a cache last saw is not enough to skip a worktree on.
  const listed = await client
    .request("worktree.listByWorkspacePaths", {
      workspacePaths: folders.map((folder) => folder.workspacePath),
      scriptRefs: [],
      forceRefresh: true,
    })
    .catch(() => null);
  if (listed === null) {
    return failed(`Could not read the project's folders on ${computer}.`);
  }
  const resolved: ResolvedFolder[] = [];
  for (const folder of folders) {
    const summary = listed.workspaces.find(
      (entry) => entry.workspacePath === folder.workspacePath,
    );
    // Unresolved is not "not a Git folder": nothing is known about it.
    if (summary === undefined || summary.resolvedAt === null) {
      return failed(
        `Could not check the folder ${folder.name} on ${computer}.`,
      );
    }
    if (summary.presence === "absent") {
      return failed(
        `The folder ${folder.name} is not on ${computer} any more.`,
      );
    }
    resolved.push({ folder, summary });
  }
  return { kind: "read", resolved };
}

/** The branch a Git folder's new worktree starts from. */
async function sourceBranch(
  input: SourceInput,
): Promise<{ readonly kind: "source"; readonly source: string } | Failed> {
  const { folder, summary } = input;
  const saved = await savedSource(input);
  if (saved.kind === "failed") return saved;
  const source = saved.source ?? newWorktreeSource(summary);
  if (source === null) {
    return failed(`The folder ${folder.name} has no branch to start from.`);
  }
  // A saved branch other than the checked-out one has its own commits.
  const needsCommit =
    saved.source === null || saved.source === mainCheckoutBranch(summary);
  if (needsCommit && !mainCheckoutHasCommit(summary)) {
    return failed(`The folder ${folder.name} has no commit to start from.`);
  }
  return { kind: "source", source };
}

/**
 * The branch the project's defaults name for the folder, `null` when they name
 * none or it has since been deleted.
 */
async function savedSource(
  input: SourceInput,
): Promise<
  { readonly kind: "saved"; readonly source: string | null } | Failed
> {
  const { client, computer, project, folder, summary } = input;
  const named = projectSource(project, folder.hostId, folder.workspacePath);
  const seen =
    named === null ||
    named === summary.mainBranch ||
    summary.worktrees.some((worktree) => worktree.branch === named);
  if (seen) return { kind: "saved", source: named };
  const listed = await client
    .request("worktree.listBranches", {
      workspacePath: folder.workspacePath,
      includeRemote: true,
    })
    .catch(() => null);
  if (listed === null) {
    return failed(
      `Could not read the branches of ${folder.name} on ${computer}.`,
    );
  }
  const exists = listed.branches.some((branch) => branch.name === named);
  return { kind: "saved", source: exists ? named : null };
}

function chosenFolders(
  project: Project,
  hostId: string,
  computer: string,
  folderNames: ReadonlyArray<string>,
):
  | { readonly kind: "ready"; readonly folders: ReadonlyArray<ProjectFolder> }
  | Failed {
  const here = project.folders.filter((folder) => folder.hostId === hostId);
  const noneHere = here.length === 0 && project.folders.length > 0;
  if (noneHere) {
    return failed(
      `This project has no folder on ${computer}. Add one in the project's Repositories tab.`,
    );
  }
  const names = folderNames.map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) return { kind: "ready", folders: here };
  const matches = (folder: ProjectFolder, name: string): boolean =>
    [folder.name, folder.repo?.repo ?? folder.name].some(
      (candidate) => candidate.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
  const unknown = names.filter(
    (name) => !here.some((folder) => matches(folder, name)),
  );
  if (unknown.length > 0) {
    const valid =
      here.length === 0
        ? "This project has no folders. Add one in the project's Repositories tab."
        : `This project's folders on ${computer}: ${here.map((folder) => folder.name).join(", ")}.`;
    return failed(`Unknown folder: ${unknown.join(", ")}. ${valid}`);
  }
  return {
    kind: "ready",
    folders: here.filter((folder) =>
      names.some((name) => matches(folder, name)),
    ),
  };
}

/** The branch the project says new worktrees of the folder start from. */
function projectSource(
  project: Project,
  hostId: string,
  workspacePath: string,
): string | null {
  const byKey = project.defaults?.worktreeByFolderKey;
  const key = projectFolderKey(hostId, workspacePath);
  if (byKey === undefined || !Object.hasOwn(byKey, key)) return null;
  const choice = byKey[key];
  if (choice.kind !== "worktree") return null;
  return choice.branch.type === "new"
    ? choice.branch.source
    : choice.branch.name;
}

function failed(reason: string): Failed {
  return { kind: "failed", reason };
}

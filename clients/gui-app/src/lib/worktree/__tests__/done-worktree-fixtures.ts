import type { WorktreeHostEntryV16 } from "@traycer/protocol/host/worktree-schemas";
import type { DoneWorktreeFacts } from "@/lib/worktree/done-worktree-verdict";

export const TASK_ID = "task-1";
export const OTHER_TASK_ID = "task-2";

export function taskOwner(epicId: string) {
  return {
    epicId,
    ownerKind: "chat" as const,
    ownerId: `chat-${epicId}`,
    updatedAt: 1,
  };
}

/** A worktree of the task's: clean, pushed, not merged yet. */
export function worktreeFixture(
  overrides: Partial<WorktreeHostEntryV16>,
): WorktreeHostEntryV16 {
  return {
    worktreePath: "/wt/feature",
    repoLabel: "acme/app",
    repoIdentifier: { owner: "acme", repo: "app" },
    branch: "feat/x",
    inUse: false,
    uncommittedCount: 0,
    gitRemovable: true,
    scripts: null,
    owners: [taskOwner(TASK_ID)],
    lastActivityAt: null,
    branchStatus: { ahead: 0, behind: 0, mergedIntoDefault: false },
    createdAt: null,
    prState: "open",
    prNumber: 1,
    prUrl: null,
    mergedHeadShaMatches: false,
    submodules: [],
    atBaseCommit: false,
    resolvedAt: 1,
    presence: "present",
    gitUnreadable: false,
    ...overrides,
  };
}

type SubmoduleFact = WorktreeHostEntryV16["submodules"][number];

export function submoduleFixture(
  overrides: Partial<SubmoduleFact>,
): SubmoduleFact {
  return {
    repoIdentifier: { owner: "acme", repo: "lib" },
    branch: "feat/lib",
    prState: "none",
    prNumber: null,
    prUrl: null,
    mergedHeadShaMatches: false,
    mergedIntoDefault: false,
    atPinnedCommit: false,
    unmergedCommitCount: 2,
    unmergedCommitSubjects: null,
    ...overrides,
  };
}

/** Every fact read, and nothing found that deleting would take. */
export function factsFixture(
  entry: Partial<WorktreeHostEntryV16>,
  overrides: Partial<Omit<DoneWorktreeFacts, "entry">>,
): DoneWorktreeFacts {
  return {
    entry: worktreeFixture(entry),
    files: [],
    filesFingerprint: "fingerprint",
    submodules: { kind: "none" },
    holders: [],
    terminals: { kind: "read", running: [] },
    ...overrides,
  };
}

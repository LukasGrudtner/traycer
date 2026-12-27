import { describe, expect, it } from "vitest";
import type { WorktreeBusyHolder } from "@traycer/protocol/framework/worktree-busy-holders";
import type { WorktreeHostEntryV16 } from "@traycer/protocol/host/worktree-schemas";
import {
  describeDoneWorktreeLosses,
  doneWorktreeVerdict,
  type DoneWorktreeFacts,
  type DoneWorktreeVerdict,
} from "@/lib/worktree/done-worktree-verdict";
import {
  OTHER_TASK_ID,
  factsFixture,
  submoduleFixture,
  taskOwner,
  TASK_ID,
} from "./done-worktree-fixtures";

interface VerdictCase {
  readonly state: string;
  readonly entry: Partial<WorktreeHostEntryV16>;
  readonly facts: Partial<Omit<DoneWorktreeFacts, "entry">>;
  readonly verdict: DoneWorktreeVerdict;
}

const NEVER_PUSHED = { ahead: null, behind: null, mergedIntoDefault: false };

function holder(epicId: string): WorktreeBusyHolder {
  return {
    ownerRef: { epicId, ownerKind: "chat", ownerId: "c" },
    holdKind: "active-run-cwd",
    activity: "working",
    label: "run",
  };
}

const CASES: readonly VerdictCase[] = [
  {
    state: "clean, pull request merged at this commit",
    entry: { prState: "merged", mergedHeadShaMatches: true },
    facts: {},
    verdict: "delete",
  },
  {
    state: "clean, contained in the default branch",
    entry: {
      branchStatus: { ahead: null, behind: null, mergedIntoDefault: true },
    },
    facts: {},
    verdict: "delete",
  },
  {
    state: "clean, never changed",
    entry: { atBaseCommit: true, branchStatus: NEVER_PUSHED, prState: "none" },
    facts: {},
    verdict: "delete",
  },
  {
    state: "clean, every commit pushed, not merged yet",
    entry: {},
    facts: {},
    verdict: "delete",
  },
  {
    state: "pushed, merge status not looked up",
    entry: { prState: null },
    facts: {},
    verdict: "delete",
  },
  {
    state: "uncommitted changes, though merged",
    entry: {
      uncommittedCount: 2,
      prState: "merged",
      mergedHeadShaMatches: true,
    },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "unpushed commits",
    entry: {
      branchStatus: { ahead: 2, behind: 0, mergedIntoDefault: false },
    },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "never pushed",
    entry: { branchStatus: NEVER_PUSHED, prState: "none" },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "no remote branch any more",
    entry: { branchStatus: NEVER_PUSHED, prState: "closed" },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "branch position unknown",
    entry: { branchStatus: null, prState: "none" },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "Git cannot read it",
    entry: { gitUnreadable: true, gitRemovable: false },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "Git cannot remove it",
    entry: { gitRemovable: false },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "detached HEAD",
    entry: { branch: null },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "a submodule branch not proven merged",
    entry: {
      prState: "merged",
      mergedHeadShaMatches: true,
      submodules: [submoduleFixture({})],
    },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "a submodule at its pinned commit",
    entry: { submodules: [submoduleFixture({ atPinnedCommit: true })] },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "not resolved by the host yet",
    entry: { resolvedAt: null },
    facts: {},
    verdict: "unresolved",
  },
  {
    state: "a merge status still to come",
    entry: {
      branchStatus: { ahead: 2, behind: 0, mergedIntoDefault: false },
      prState: null,
    },
    facts: {},
    verdict: "unresolved",
  },
  {
    state: "a submodule's merge status still to come",
    entry: { submodules: [submoduleFixture({ prState: null })] },
    facts: {},
    verdict: "at-risk",
  },
  {
    state: "the agent is working",
    entry: { inUse: true },
    facts: { holders: [holder(TASK_ID)] },
    verdict: "running",
  },
  {
    state: "in use, holders unreadable",
    entry: { inUse: true },
    facts: { holders: null },
    verdict: "busy",
  },
  {
    state: "in use, no holder named",
    entry: { inUse: true },
    facts: {},
    verdict: "busy",
  },
  {
    state: "held by another task that owns nothing there",
    entry: {},
    facts: { holders: [holder(OTHER_TASK_ID)] },
    verdict: "shared",
  },
  {
    state: "something holds it, though the listing says idle",
    entry: {},
    facts: {
      holders: [holder(TASK_ID)],
    },
    verdict: "running",
  },
  {
    state: "a program running in a terminal there",
    entry: {},
    facts: {
      terminals: {
        kind: "read",
        running: [{ sessionId: "s", processName: "vim" }],
      },
    },
    verdict: "running",
  },
  {
    state: "terminals unreadable",
    entry: {},
    facts: { terminals: { kind: "unknown" } },
    verdict: "at-risk",
  },
  {
    state: "a submodule the listing does not record",
    entry: {},
    facts: { submodules: { kind: "present", paths: ["vendor/lib"] } },
    verdict: "at-risk",
  },
  {
    state: "submodules unknown",
    entry: {},
    facts: { submodules: { kind: "unknown" } },
    verdict: "at-risk",
  },
  {
    state: "changed files the listing does not count",
    entry: {},
    facts: { files: ["a"] },
    verdict: "at-risk",
  },
  {
    state: "changed files unlisted",
    entry: {},
    facts: { files: null },
    verdict: "at-risk",
  },
  {
    state: "used by another task too, though merged",
    entry: {
      prState: "merged",
      mergedHeadShaMatches: true,
      owners: [taskOwner(TASK_ID), taskOwner(OTHER_TASK_ID)],
    },
    facts: {},
    verdict: "shared",
  },
  {
    state: "no longer the task's",
    entry: { owners: [] },
    facts: {},
    verdict: "not-owned",
  },
];

describe("doneWorktreeVerdict", () => {
  it.each(CASES)("$state: $verdict", ({ entry, facts, verdict }) => {
    expect(doneWorktreeVerdict(factsFixture(entry, facts), TASK_ID)).toBe(
      verdict,
    );
  });
});

describe("describeDoneWorktreeLosses", () => {
  const losses = (
    entry: Partial<WorktreeHostEntryV16>,
    facts: Partial<Omit<DoneWorktreeFacts, "entry">>,
  ) => describeDoneWorktreeLosses(factsFixture(entry, facts), "this computer");

  it("lists uncommitted files as lost and unpushed commits as staying on their branch", () => {
    expect(
      losses(
        {
          uncommittedCount: 5,
          branchStatus: { ahead: 1, behind: 0, mergedIntoDefault: false },
        },
        { files: ["a", "b", "c", "d", "e"] },
      ),
    ).toEqual({
      stops: [],
      lost: ["5 uncommitted changes: a, b, c and 2 more"],
      mayBeLost: [],
      kept: [
        "1 commit on feat/x was never pushed. It stays on that branch on this computer",
      ],
    });
  });

  it.each([
    {
      state: "never pushed",
      entry: { branchStatus: NEVER_PUSHED, prState: "none" as const },
      mayBeLost: [],
      kept: [
        "The branch feat/x was never pushed, or its remote branch is gone. Its commits stay on that branch on this computer",
      ],
    },
    {
      state: "position unknown",
      entry: { branchStatus: null, prState: "none" as const },
      mayBeLost: [],
      kept: [
        "It is unknown whether the commits on feat/x were pushed. They stay on that branch on this computer",
      ],
    },
    {
      state: "detached",
      entry: { branch: null },
      mayBeLost: ["Commits that are on no branch may be lost"],
      kept: [],
    },
    {
      state: "unreadable",
      entry: { gitUnreadable: true },
      mayBeLost: ["Git can't read this folder, so what is in it is unknown"],
      kept: [],
    },
  ])("claims nothing as lost when $state", ({ entry, mayBeLost, kept }) => {
    expect(losses(entry, {})).toEqual({
      stops: [],
      lost: [],
      mayBeLost,
      kept,
    });
  });
});

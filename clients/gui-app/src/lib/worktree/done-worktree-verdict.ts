/**
 * What may happen to a done task's worktree. Deleting removes its folder and
 * the Git folder behind it, running over uncommitted work and closing what
 * runs there, so only facts the host has proven allow it without asking.
 * Branches stay.
 */
import { provenRemovable } from "@traycer-clients/shared/worktree/classify-worktree";
import type { WorktreeBusyHolder } from "@traycer/protocol/framework/worktree-busy-holders";
import type { WorktreeHostEntryV16 } from "@traycer/protocol/host/worktree-schemas";

export type DoneWorktreeVerdict =
  /** Nothing can be lost. */
  | "delete"
  /** Deleting would stop something. */
  | "running"
  /** Something could be lost. */
  | "at-risk"
  /** The host has not established the facts yet: read it again. */
  | "unresolved"
  /** Another task uses it too. */
  | "shared"
  /** In use, and by whom cannot be read: it may be another task's. */
  | "busy"
  /** The task no longer has an owner row on it. */
  | "not-owned";

export type DoneWorktreeSubmodules =
  | { readonly kind: "none" }
  | { readonly kind: "present"; readonly paths: readonly string[] }
  | { readonly kind: "unknown" };

/** The programs running in terminals whose folder is inside the worktree. */
export type DoneWorktreeTerminals =
  | {
      readonly kind: "read";
      readonly running: readonly {
        readonly sessionId: string;
        readonly processName: string;
      }[];
    }
  | { readonly kind: "unknown" };

/** Everything read about one worktree, the grounds for deleting it. */
export interface DoneWorktreeFacts {
  readonly entry: WorktreeHostEntryV16;
  /** The changed files, `null` where they could not be listed. */
  readonly files: readonly string[] | null;
  /** The host's digest of those changes. */
  readonly filesFingerprint: string | null;
  readonly submodules: DoneWorktreeSubmodules;
  /** What holds it busy, `null` where that could not be read. */
  readonly holders: readonly WorktreeBusyHolder[] | null;
  readonly terminals: DoneWorktreeTerminals;
}

export function otherOwnerTaskIds(
  entry: WorktreeHostEntryV16,
  taskId: string,
): string[] {
  return [
    ...new Set(
      entry.owners.flatMap((owner) =>
        owner.epicId === taskId ? [] : [owner.epicId],
      ),
    ),
  ];
}

/** What the listing alone settles, `null` where the other facts are needed. */
export function listingVerdict(
  entry: WorktreeHostEntryV16,
  taskId: string,
): "shared" | "not-owned" | null {
  if (otherOwnerTaskIds(entry, taskId).length > 0) return "shared";
  if (entry.owners.length === 0) return "not-owned";
  return null;
}

function isRunning(facts: DoneWorktreeFacts): boolean {
  return (
    facts.entry.inUse ||
    (facts.holders !== null && facts.holders.length > 0) ||
    (facts.terminals.kind === "read" && facts.terminals.running.length > 0)
  );
}

/**
 * The safety rule. Four losses it knowingly cannot see, and so deletes without
 * asking: a repository committed inside this one with no `.gitmodules`; a
 * submodule deinitialised before a switch to a branch without `.gitmodules`;
 * another task's terminal moved into the folder; and a program in a terminal
 * the host gives no name for, which counts as an idle shell.
 */
export function doneWorktreeVerdict(
  facts: DoneWorktreeFacts,
  taskId: string,
): DoneWorktreeVerdict {
  const { entry, files, submodules, terminals } = facts;
  const settled = listingVerdict(entry, taskId);
  if (settled !== null) return settled;
  // A shell or a run of another task can sit in the folder without owning it.
  if (facts.holders?.some((holder) => holder.ownerRef.epicId !== taskId)) {
    return "shared";
  }
  // Stopping what cannot be named could stop another task's work.
  if (entry.inUse && (facts.holders === null || facts.holders.length === 0)) {
    return "busy";
  }
  if (entry.resolvedAt === null) return "unresolved";
  if (isRunning(facts)) return "running";
  if (
    // A pushed superproject can pin submodule commits that were never pushed,
    // and those live only in the worktree's own Git folder.
    submodules.kind !== "none" ||
    entry.submodules.length > 0 ||
    terminals.kind === "unknown" ||
    files === null ||
    files.length > 0
  )
    return "at-risk";
  // The task is done, so its own reference holds nothing back: judged without
  // it, a clean branch with every commit pushed is proven removable.
  if (provenRemovable({ ...entry, owners: [] })) return "delete";
  return awaitsMergeStatus(entry) ? "unresolved" : "at-risk";
}

/** A merge status still to come could prove this worktree removable. */
function awaitsMergeStatus(entry: WorktreeHostEntryV16): boolean {
  if (entry.gitUnreadable || !entry.gitRemovable) return false;
  if (entry.uncommittedCount > 0 || entry.branch === null) return false;
  return entry.prState === null;
}

/** What deleting one worktree would do, one plain sentence each. */
export interface DoneWorktreeLosses {
  /** What would be stopped or closed. */
  readonly stops: readonly string[];
  /** What exists nowhere else and would be gone. */
  readonly lost: readonly string[];
  /** What may be gone. */
  readonly mayBeLost: readonly string[];
  /** Commits that are not saved elsewhere and stay on their branch. */
  readonly kept: readonly string[];
}

const LISTED_FILES_MAX = 3;

/** `place` names the computer the worktree is on, as in "on this computer". */
export function describeDoneWorktreeLosses(
  facts: DoneWorktreeFacts,
  place: string,
): DoneWorktreeLosses {
  const { entry } = facts;
  const stops = stopLines(facts);
  if (entry.gitUnreadable || !entry.gitRemovable) {
    return {
      stops,
      lost: [],
      mayBeLost: [
        "Git can't read this folder, so what is in it is unknown",
        ...unknownTerminalLines(facts.terminals),
      ],
      kept: [],
    };
  }
  const count = Math.max(entry.uncommittedCount, facts.files?.length ?? 0);
  const lost = count === 0 ? [] : [changesLine(count, facts.files ?? [])];
  const mayBeLost = [
    ...(entry.branch === null
      ? ["Commits that are on no branch may be lost"]
      : []),
    ...submoduleLines(facts),
    ...(entry.resolvedAt === null
      ? ["The check of this worktree did not finish"]
      : []),
    ...unknownTerminalLines(facts.terminals),
  ];
  const kept = keptCommitLines(entry, place);
  const nothingNamed =
    stops.length + lost.length + mayBeLost.length + kept.length === 0;
  return {
    stops,
    lost,
    mayBeLost: nothingNamed
      ? ["Its work could not be confirmed as saved elsewhere"]
      : mayBeLost,
    kept,
  };
}

function changesLine(count: number, files: readonly string[]): string {
  const summary = `${count} uncommitted change${count === 1 ? "" : "s"}`;
  if (files.length === 0) return summary;
  const listed = files.slice(0, LISTED_FILES_MAX).join(", ");
  const rest = count - Math.min(files.length, LISTED_FILES_MAX);
  return rest > 0
    ? `${summary}: ${listed} and ${rest} more`
    : `${summary}: ${listed}`;
}

function submoduleLines(facts: DoneWorktreeFacts): readonly string[] {
  const { submodules, entry } = facts;
  if (submodules.kind === "present" && submodules.paths.length > 0) {
    return submodules.paths.map(
      (path) =>
        `Work inside the submodule ${path} may not be pushed, and would be lost`,
    );
  }
  if (submodules.kind === "present" || entry.submodules.length > 0) {
    return ["Work inside a submodule may not be pushed, and would be lost"];
  }
  if (submodules.kind === "none") return [];
  return [
    "It is unknown whether it has submodules. Work inside one may not be pushed, and would be lost",
  ];
}

/** Deleting a worktree keeps its branch, so these commits are not lost. */
function keptCommitLines(
  entry: WorktreeHostEntryV16,
  place: string,
): readonly string[] {
  const { branch, branchStatus: status, prState } = entry;
  if (branch === null) return [];
  const landed =
    (prState === "merged" && entry.mergedHeadShaMatches) ||
    entry.atBaseCommit ||
    status?.mergedIntoDefault === true;
  if (landed) return [];
  if (prState === "merged") {
    return [
      `The merged pull request does not include the latest work on ${branch}. Those commits stay on that branch on ${place}`,
    ];
  }
  if (status === null) {
    return [
      `It is unknown whether the commits on ${branch} were pushed. They stay on that branch on ${place}`,
    ];
  }
  if (status.ahead === null) {
    return [
      `The branch ${branch} was never pushed, or its remote branch is gone. Its commits stay on that branch on ${place}`,
    ];
  }
  if (status.ahead === 0) return [];
  return [
    status.ahead === 1
      ? `1 commit on ${branch} was never pushed. It stays on that branch on ${place}`
      : `${status.ahead} commits on ${branch} were never pushed. They stay on that branch on ${place}`,
  ];
}

/** Whether an agent is working there, as opposed to anything else running. */
export function agentIsWorking(facts: DoneWorktreeFacts): boolean {
  return (facts.holders ?? []).some(isWorkingAgent);
}

export function isWorkingAgent(holder: WorktreeBusyHolder): boolean {
  if (holder.activity !== "working") return false;
  if (holder.holdKind === "terminal-agent-pty") return true;
  return holder.holdKind === "chat-turn" && holder.chatTier !== "background";
}

function holderLine(holder: WorktreeBusyHolder): string {
  if (isWorkingAgent(holder)) return "An agent is still working";
  switch (holder.holdKind) {
    case "chat-turn":
      return "A chat still has work running";
    case "terminal-agent-pty":
      return "An agent's terminal session is open";
    case "supervised-shell":
      // The host appends the folder to the command's description.
      return `A command an agent started is running: ${holder.label.split(" cwd=")[0]}`;
    case "active-run-cwd":
      return "A run is using it";
  }
}

function stopLines(facts: DoneWorktreeFacts): readonly string[] {
  const { holders, terminals } = facts;
  return [
    ...new Set((holders ?? []).map(holderLine)),
    ...terminalLines(terminals),
  ];
}

/** Not knowing is no claim that something runs, so it is not among the stops. */
function unknownTerminalLines(
  terminals: DoneWorktreeTerminals,
): readonly string[] {
  return terminals.kind === "unknown"
    ? [
        "It is unknown whether a program is running in a terminal there. Deleting closes any terminal in it",
      ]
    : [];
}

function terminalLines(terminals: DoneWorktreeTerminals): readonly string[] {
  if (terminals.kind === "unknown") return [];
  const names = terminals.running.map((terminal) => terminal.processName);
  return [...new Set(names)].map((name) => {
    const count = names.filter((entry) => entry === name).length;
    return count === 1
      ? `A terminal is running ${name}. Deleting closes it`
      : `${count} terminals are running ${name}. Deleting closes them`;
  });
}

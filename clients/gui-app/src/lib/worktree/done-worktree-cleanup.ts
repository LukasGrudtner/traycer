/**
 * Deletes a done task's worktrees when nothing can be lost, and asks when
 * something could be. A fact that is missing or stale keeps the worktree.
 *
 * It runs on its own once started: what marked the task done may be gone with
 * the task's tabs.
 */
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { WorktreeBusyHolder } from "@traycer/protocol/framework/worktree-busy-holders";
import type { OrganizationView } from "@traycer/protocol/host/organization/contracts";
import { purgeIntentsForRemovedWorktrees } from "@/hooks/epic/use-epic-sweep-worktrees-mutation";
import { invalidateWorktreeListingAndBindingCaches } from "@/hooks/worktree/invalidations";
import { WORKTREE_HOST_LISTING_PARAMS } from "@/hooks/worktree/use-worktree-host-listing";
import { isTaskDone } from "@/hooks/organization/use-task-lifecycle";
import {
  runWorktreeCleanup,
  worktreeCleanupFailureDetail,
  type WorktreeCleanupOutcome,
} from "@/lib/epics/run-worktree-cleanup";
import type { HostRpcRegistry } from "@/lib/host";
import type { DurableStreamTransport } from "@/lib/host/durable-stream-transport";
import { appLogger } from "@/lib/logger";
import {
  captureAccountWriteLifetime,
  type AccountWriteLifetime,
} from "@/lib/persist/preference-storage";
import { withHostQueryErrorBoundary } from "@/lib/query/host-query-error-boundary";
import { hostQueryKeys } from "@/lib/query-keys";
import { reportableWarningToast } from "@/lib/reportable-error-toast";
import {
  clientOf,
  proveWorktrees,
  readNow,
  type DoneWorktreeProofSource,
  type FoundWorktree,
  type WorktreeProof,
} from "@/lib/worktree/done-worktree-proof";
import {
  agentIsWorking,
  describeDoneWorktreeLosses,
  isWorkingAgent,
  type DoneWorktreeFacts,
} from "@/lib/worktree/done-worktree-verdict";
import { useProjectsStore } from "@/stores/projects/projects-store";
import {
  askAboutDoneWorktree,
  doneWorktreeCancellations,
  requestDoneWorktreeCleanup,
  setDoneWorktreeKept,
  useDoneWorktreeStore,
  type DoneWorktreeQuestionItem,
  type DoneWorktreeRequest,
} from "@/stores/worktree/done-worktree-store";

/** How long a label command may take to be saved before it is given up on. */
const SAVE_ATTEMPTS = 60;
const SAVE_RETRY_MS = 1_000;

export interface DoneWorktreeCleanupDeps extends DoneWorktreeProofSource {
  /** The computers that can be reached now. */
  readonly reachableHostIds: readonly string[];
  /** Every computer of the account, `null` where that is not known. */
  readonly knownHostIds: readonly string[] | null;
  readonly hostLabel: (hostId: string) => string;
  /** The computer as named in "on this computer". */
  readonly hostPlace: (hostId: string) => string;
  readonly openStreamTransport: (hostId: string) => DurableStreamTransport;
}

interface FiledTask {
  readonly title: string;
  readonly startedByMainChat: boolean;
  /** Where the project's main chat runs, and so the tasks it starts. */
  readonly mainChatHostId: string | null;
}

interface Deletion {
  readonly found: FoundWorktree;
  readonly stopOwners: boolean;
}

/** One computer's answer: the task's worktrees, `null` when not judged. */
interface HostRead {
  readonly hostId: string;
  readonly rows: readonly FoundWorktree[] | null;
  /** Worktrees of the task's there that the proof left out. */
  readonly missing: number;
  /** Not judged because the task could not be confirmed as done. */
  readonly unconfirmed: boolean;
}

interface Tally {
  readonly removed: string[];
  readonly failed: WorktreeCleanupOutcome["failed"][number][];
  readonly uncertain: string[];
}

/** One run over one task. */
interface Run {
  readonly request: DoneWorktreeRequest;
  readonly deps: DoneWorktreeCleanupDeps;
  readonly taskName: string;
  /** Deletions not yet reported. */
  readonly tally: Tally;
  /** Everything this run has deleted. */
  readonly removed: string[];
  /** The task's cancellations when the run started. */
  readonly cancellations: number;
  /** The account the run started under: nothing is forgotten for a later one. */
  readonly lifetime: AccountWriteLifetime;
}

function filedTask(taskId: string): FiledTask | null {
  for (const project of useProjectsStore.getState().projects) {
    const task = project.tasks.find((entry) => entry.taskId === taskId);
    if (task === undefined) continue;
    return {
      title: task.title,
      startedByMainChat: task.startedByMainChat,
      mainChatHostId: project.mainChat?.hostId ?? null,
    };
  }
  return null;
}

/** Marking a task done deletes worktrees only for one the main chat started. */
export function requestCleanupOfMarkedTask(
  request: Omit<DoneWorktreeRequest, "trigger">,
): void {
  if (filedTask(request.taskId)?.startedByMainChat !== true) return;
  requestDoneWorktreeCleanup({ ...request, trigger: "marked" });
}

type DoneState =
  | "done"
  | "not-done"
  | "unsaved"
  | "unknown"
  /** The window now looks at another account or computer. */
  | "moved";

/** Whether the account or the computer the run was started on is gone. */
function moved(request: DoneWorktreeRequest): boolean {
  const { organizationClient, organizationHostId, userId } = request;
  return (
    organizationClient.getActiveHostId() !== organizationHostId ||
    organizationClient.getRequestContextUserId() !== userId
  );
}

/**
 * `waitsForTask`: with no command of the run's own to wait for, any change
 * still on its way to this task's labels holds the answer back. Without it such
 * a change passes unless it takes the task's "Done" away, which the view
 * already shows.
 */
async function readDoneState(
  request: DoneWorktreeRequest,
  queryClient: QueryClient,
  waitsForTask: boolean,
): Promise<DoneState> {
  const { organizationClient: client, userId, taskId, commandId } = request;
  if (moved(request)) return "moved";
  const params = { taskIds: [taskId] };
  const queryKey = [
    ...hostQueryKeys.method<HostRpcRegistry, "organization.read">(
      request.organizationHostId,
      "organization.read",
      params,
    ),
    userId,
    "confirm-done",
  ];
  let view: OrganizationView;
  try {
    view = await readNow(queryClient, queryKey, () =>
      withHostQueryErrorBoundary("organization.read", () =>
        client.request("organization.read", params),
      ),
    );
  } catch {
    return "unknown";
  }
  if (
    commandId !== null &&
    view.failures.some((failure) => failure.commandIds.includes(commandId))
  )
    return "not-done";
  const waiting = view.pending.some((entry) =>
    commandId === null
      ? waitsForTask && entry.scope === `labels:${taskId}`
      : entry.commandIds.includes(commandId),
  );
  if (!view.ready || waiting) return "unsaved";
  return isTaskDone(view, userId, taskId) ? "done" : "not-done";
}

/**
 * Whether the task is done and saved so, waiting while the answer is not in.
 * A command the host accepted can still fail.
 */
async function confirmDone(
  request: DoneWorktreeRequest,
  queryClient: QueryClient,
): Promise<boolean> {
  for (let attempt = 1; ; attempt += 1) {
    const state = await readDoneState(request, queryClient, true);
    if (state === "done") return true;
    // Neither gets better by waiting.
    if (state === "not-done" || state === "moved") return false;
    if (attempt === SAVE_ATTEMPTS) return false;
    await new Promise<void>((resolve) => setTimeout(resolve, SAVE_RETRY_MS));
  }
}

function calledOff(run: Run): boolean {
  return doneWorktreeCancellations(run.request.taskId) !== run.cancellations;
}

/**
 * Whether the run may still delete: not called off, and the same account on the
 * same computer. Checked without waiting, right before acting.
 */
function stillWanted(run: Run): boolean {
  return !calledOff(run) && !moved(run.request);
}

/**
 * The paths of the task's worktrees on one computer, from the plain listing.
 * The facts about them are read again before anything is done.
 */
async function ownedPaths(
  run: Run,
  hostId: string,
): Promise<readonly string[]> {
  const listed = await readNow(
    run.deps.queryClient,
    hostQueryKeys.method<HostRpcRegistry, "worktree.listAllForHost">(
      hostId,
      "worktree.listAllForHost",
      WORKTREE_HOST_LISTING_PARAMS,
    ),
    () =>
      withHostQueryErrorBoundary("worktree.listAllForHost", () =>
        clientOf(run.deps, hostId).request(
          "worktree.listAllForHost",
          WORKTREE_HOST_LISTING_PARAMS,
        ),
      ),
  );
  return listed.worktrees.flatMap((entry) =>
    entry.owners.some((owner) => owner.epicId === run.request.taskId)
      ? [entry.worktreePath]
      : [],
  );
}

/** `null` when they cannot be read, which deletes nothing. */
async function proveOrNull(
  run: Run,
  hostId: string,
  paths: readonly string[],
): Promise<WorktreeProof | null> {
  try {
    return await proveWorktrees(run.deps, hostId, paths, run.request.taskId);
  } catch (error) {
    appLogger.warn("[done-worktree] couldn't read a computer's worktrees", {
      hostId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Two computers can hold a worktree at the same path. */
function keyOf(hostId: string, worktreePath: string): string {
  return JSON.stringify([hostId, worktreePath]);
}

function keyOfRow(row: FoundWorktree): string {
  return keyOf(row.hostId, row.facts.entry.worktreePath);
}

function isRisky(row: FoundWorktree): boolean {
  return row.verdict === "at-risk" || row.verdict === "running";
}

/**
 * One running thing, the same however busy it is. The host gives one id to all
 * of an owner's session holders, so the kind is part of it.
 */
function holderKey(holder: WorktreeBusyHolder): string {
  const { ownerRef, holdKind, holderId, label } = holder;
  return JSON.stringify([
    holderId ?? [ownerRef.ownerKind, ownerRef.ownerId, label],
    holdKind,
  ]);
}

function programKeys(facts: DoneWorktreeFacts): readonly string[] {
  return facts.terminals.kind === "read"
    ? facts.terminals.running.map((terminal) =>
        JSON.stringify([terminal.sessionId, terminal.processName]),
      )
    : [];
}

/** What is running there, as far as a person agrees to stopping it. */
function runningIn(facts: DoneWorktreeFacts): readonly string[] {
  return [
    ...(facts.holders ?? []).map(holderKey),
    ...programKeys(facts),
    ...(facts.terminals.kind === "unknown" ? ["unread terminals"] : []),
  ];
}

function workingAgentsIn(facts: DoneWorktreeFacts): readonly string[] {
  return (facts.holders ?? []).filter(isWorkingAgent).map(holderKey);
}

/** What can change the files: working agents, their shells and programs. */
function writersIn(facts: DoneWorktreeFacts): readonly string[] {
  return [
    ...workingAgentsIn(facts),
    ...(facts.holders ?? [])
      .filter((holder) => holder.holdKind === "supervised-shell")
      .map(holderKey),
    ...programKeys(facts),
  ];
}

function hasNew(before: readonly string[], after: readonly string[]): boolean {
  return after.some((item) => !before.includes(item));
}

function differs(before: unknown, after: unknown): boolean {
  return JSON.stringify(before) !== JSON.stringify(after);
}

/**
 * What the person who was shown a worktree has not agreed to, a sentence each.
 * While something they agreed to stop is still writing there, what it writes
 * goes with it, so files and commits are not compared. Something that has
 * ended is no change by itself.
 */
function changesSince(
  shown: FoundWorktree,
  now: FoundWorktree,
): readonly string[] {
  const before = shown.facts;
  const after = now.facts;
  const stillWritten = writersIn(after);
  const writing = writersIn(before).some((item) => stillWritten.includes(item));
  const running =
    hasNew(runningIn(before), runningIn(after)) ||
    hasNew(workingAgentsIn(before), workingAgentsIn(after));
  const files =
    !writing &&
    differs(
      [before.files, before.filesFingerprint, before.entry.uncommittedCount],
      [after.files, after.filesFingerprint, after.entry.uncommittedCount],
    );
  const commits =
    !writing &&
    differs(
      [
        before.entry.branchStatus,
        before.entry.prState,
        before.entry.mergedHeadShaMatches,
      ],
      [
        after.entry.branchStatus,
        after.entry.prState,
        after.entry.mergedHeadShaMatches,
      ],
    );
  const named = [
    ...(running ? ["What is running there changed."] : []),
    ...(before.entry.branch !== after.entry.branch
      ? ["The branch changed."]
      : []),
    ...(differs(before.submodules, after.submodules)
      ? ["Its submodules changed."]
      : []),
    ...(files ? ["Files were changed again."] : []),
    ...(commits ? ["The commits on the branch changed."] : []),
  ];
  if (named.length > 0) return named;
  return !writing && before.entry.lastActivityAt !== after.entry.lastActivityAt
    ? ["There was new activity there."]
    : [];
}

/**
 * Deletes one computer's worktrees. Whether the run is still wanted is checked
 * with nothing to wait for between that and the deletion.
 */
async function remove(
  run: Run,
  hostId: string,
  deletions: readonly Deletion[],
): Promise<void> {
  if (!stillWanted(run)) return;
  const { deps, tally } = run;
  const targets = deletions.map((deletion) => ({
    worktreePath: deletion.found.facts.entry.worktreePath,
    branch: deletion.found.facts.entry.branch,
    repoIdentifier: deletion.found.facts.entry.repoIdentifier,
    stopOwners: deletion.stopOwners,
  }));
  const outcome = await runWorktreeCleanup(deps.openStreamTransport, {
    hostId,
    paths: targets.map((target) => target.worktreePath),
    source: "task_sweep",
    epicId: run.request.taskId,
    stopOwnersPaths: new Set(
      targets.flatMap((target) =>
        target.stopOwners ? [target.worktreePath] : [],
      ),
    ),
  });
  purgeIntentsForRemovedWorktrees(
    hostId,
    targets,
    outcome.removed,
    run.lifetime,
  );
  invalidateWorktreeListingAndBindingCaches(deps.queryClient, hostId);
  tally.removed.push(...outcome.removed.map((path) => keyOf(hostId, path)));
  tally.failed.push(...outcome.failed);
  tally.uncertain.push(...outcome.uncertain);
}

function couldNotConfirm(run: Run): void {
  if (!stillWanted(run)) return;
  toast.info(
    `Couldn't confirm that ${run.taskName} is still done, so its worktree was kept`,
  );
}

/**
 * Deletes what was just proven, after one more read of the done state: the
 * proof takes long enough for the task to be taken back elsewhere.
 */
async function removeIfStillDone(
  run: Run,
  hostId: string,
  deletions: readonly Deletion[],
): Promise<void> {
  if (deletions.length === 0) return;
  const state = await readDoneState(run.request, run.deps.queryClient, false);
  if (state !== "done") {
    couldNotConfirm(run);
    return;
  }
  await remove(run, hostId, deletions);
}

/**
 * One computer on its own: finds the task's worktrees, proves them, and at once
 * deletes those nothing can be lost from. No other computer is waited for.
 */
async function sweepHost(run: Run, hostId: string): Promise<HostRead> {
  const unread = { hostId, rows: null, missing: 0, unconfirmed: false };
  let paths: readonly string[];
  try {
    paths = await ownedPaths(run, hostId);
  } catch {
    return unread;
  }
  if (paths.length === 0) return { ...unread, rows: [] };
  if (!(await confirmDone(run.request, run.deps.queryClient))) {
    return { ...unread, unconfirmed: true };
  }
  const proof = await proveOrNull(run, hostId, paths);
  if (proof === null) return unread;
  await removeIfStillDone(
    run,
    hostId,
    proof.rows
      .filter((row) => row.verdict === "delete")
      .map((found) => ({ found, stopOwners: false })),
  );
  return { ...unread, rows: proof.rows, missing: proof.missing };
}

function questionItem(run: Run, row: FoundWorktree): DoneWorktreeQuestionItem {
  const { facts, hostId } = row;
  return {
    key: keyOfRow(row),
    repoLabel: facts.entry.repoLabel,
    branch: facts.entry.branch,
    computer: run.deps.hostLabel(hostId),
    agentWorking: agentIsWorking(facts),
    ...describeDoneWorktreeLosses(facts, run.deps.hostPlace(hostId)),
  };
}

/**
 * Reports what was deleted so far. `partial` says other worktrees of the task's
 * are still there.
 */
function reportDeletions(run: Run, partial: boolean): void {
  const { tally, removed, taskName } = run;
  reportOutcome(taskName, tally, partial);
  removed.push(...tally.removed);
  tally.removed.length = 0;
  tally.failed.length = 0;
  tally.uncertain.length = 0;
}

function reportOutcome(taskName: string, tally: Tally, partial: boolean): void {
  const removed = tally.removed.length;
  const failed = tally.failed.length;
  const uncertain = tally.uncertain.length;
  const count = removed + failed + uncertain;
  if (count === 0) return;
  if (removed === count) {
    toast.success(`Deleted ${deletedNoun(count, partial)} of ${taskName}`);
    return;
  }
  const deleted =
    removed > 0 ? `Deleted ${removed} of ${count} worktrees. ` : "";
  const message =
    failed > 0
      ? `${deleted}Couldn't delete ${failed === 1 ? "the worktree" : "worktrees"} of ${taskName}`
      : `${deleted}Lost contact while deleting ${uncertain === 1 ? "the worktree" : "worktrees"} of ${taskName}, which may or may not be gone`;
  const detail = worktreeCleanupFailureDetail(tally.failed);
  reportableWarningToast(
    message,
    detail === null ? undefined : { description: detail },
    {
      title: "Worktree not deleted",
      message: null,
      code: null,
      source: "Done task worktree",
    },
  );
}

function deletedNoun(count: number, partial: boolean): string {
  if (partial) return count === 1 ? "a worktree" : `${count} worktrees`;
  return count === 1 ? "the worktree" : "the worktrees";
}

/** Why some worktree was kept without a question. */
interface Kept {
  /** Computers that could not be reached. */
  readonly unreachable: readonly string[];
  /** Something runs there, and whose it is cannot be read. */
  readonly busy: boolean;
  /** Its facts could not be read. */
  readonly unchecked: boolean;
  /** Another task uses it. */
  readonly shared: boolean;
}

function keptIn(
  unreachable: readonly string[],
  rows: readonly FoundWorktree[],
  unchecked: boolean,
): Kept {
  return {
    unreachable,
    busy: rows.some((row) => row.verdict === "busy"),
    unchecked,
    shared: rows.some((row) => row.verdict === "shared"),
  };
}

function keptMessage(run: Run, kept: Kept): string | null {
  const { taskName } = run;
  if (kept.unreachable.length > 0) {
    return `Couldn't reach ${kept.unreachable.map(run.deps.hostLabel).join(", ")}, so the worktree of ${taskName} was kept`;
  }
  if (kept.busy) {
    return `Something is still running in the worktree of ${taskName}, so it was kept`;
  }
  if (kept.unchecked) {
    return `Couldn't check a worktree of ${taskName}, so it was left as it is`;
  }
  if (kept.shared) {
    return `The worktree of ${taskName} was kept: another task also uses it`;
  }
  return null;
}

/** One short message, however many worktrees or computers it is about. */
function sayKept(run: Run, kept: Kept): void {
  const message = keptMessage(run, kept);
  if (message !== null && stillWanted(run)) toast.info(message);
}

function sayMoved(run: Run): void {
  if (calledOff(run)) return;
  toast.info(
    `The account or computer changed, so the worktree of ${run.taskName} was kept`,
  );
}

/** What came of one computer's share of an agreed deletion. */
interface Answered {
  /** To be asked about again. */
  readonly risky: readonly FoundWorktree[];
  readonly changes: readonly string[];
  /** Judged again, `null` when that could not be done. */
  readonly rows: readonly FoundWorktree[] | null;
  readonly missing: number;
}

/**
 * What the person agreed to delete on one computer, proven again first. What
 * has changed since they were asked is left for another question.
 */
async function removeAnswered(
  run: Run,
  hostId: string,
  shown: readonly FoundWorktree[],
): Promise<Answered> {
  const nothing = { risky: [], changes: [], rows: [], missing: 0 };
  if (!(await confirmDone(run.request, run.deps.queryClient))) {
    couldNotConfirm(run);
    return nothing;
  }
  const proof = await proveOrNull(
    run,
    hostId,
    shown.map((row) => row.facts.entry.worktreePath),
  );
  if (proof === null) return { ...nothing, rows: null };
  const before = new Map(shown.map((row) => [keyOfRow(row), row]));
  const judged = proof.rows.map((row) => {
    const seen = before.get(keyOfRow(row));
    return {
      row,
      changes:
        seen === undefined || !isRisky(row) ? [] : changesSince(seen, row),
    };
  });
  await removeIfStillDone(
    run,
    hostId,
    judged.flatMap(({ row, changes }) =>
      row.verdict === "delete" || (isRisky(row) && changes.length === 0)
        ? [
            {
              found: row,
              // Only what the person was told about is stopped.
              stopOwners: row.verdict === "running" && row.facts.entry.inUse,
            },
          ]
        : [],
    ),
  );
  const again = judged.filter((entry) => entry.changes.length > 0);
  return {
    risky: again.map((entry) => entry.row),
    changes: again.flatMap((entry) => entry.changes),
    rows: proof.rows,
    missing: proof.missing,
  };
}

function hostsOf(rows: readonly FoundWorktree[]): readonly string[] {
  return [...new Set(rows.map((row) => row.hostId))];
}

/** Asks about what could be lost, and acts on the answer. */
async function askAndRemove(
  run: Run,
  risky: readonly FoundWorktree[],
): Promise<void> {
  const { request, deps, taskName } = run;
  let asked = risky;
  let changes: readonly string[] = [];
  while (asked.length > 0) {
    // Undone while the facts were read: nothing to ask.
    if (!(await confirmDone(request, deps.queryClient))) return;
    if (!stillWanted(run)) return;
    const answer = await askAboutDoneWorktree({
      taskId: request.taskId,
      userId: request.userId,
      taskName,
      items: asked.map((row) => questionItem(run, row)),
      changes,
      deleted: run.removed.length,
    });
    if (moved(request)) {
      sayMoved(run);
      return;
    }
    if (answer === "keep") return;
    const shown = asked;
    // Each computer on its own, none waiting for another.
    const answered = await Promise.all(
      hostsOf(shown).map((hostId) =>
        removeAnswered(
          run,
          hostId,
          shown.filter((row) => row.hostId === hostId),
        ),
      ),
    );
    const kept = keptIn(
      [],
      answered.flatMap((host) => host.rows ?? []),
      answered.some((host) => host.rows === null || host.missing > 0),
    );
    asked = answered.flatMap((host) => host.risky);
    changes = [...new Set(answered.flatMap((host) => host.changes))];
    reportDeletions(run, asked.length > 0 || keptMessage(run, kept) !== null);
    sayKept(run, kept);
  }
}

/** Remembers which computers still hold a worktree of the task's. */
function recordKept(
  taskId: string,
  reads: readonly HostRead[],
  removed: readonly string[],
): void {
  for (const { hostId, rows, missing } of reads) {
    if (rows === null) continue;
    setDoneWorktreeKept(
      taskId,
      hostId,
      missing > 0 ||
        rows.some(
          (row) =>
            row.verdict !== "not-owned" && !removed.includes(keyOfRow(row)),
        ),
    );
  }
}

/**
 * Where to look: the computer the task was started on where that is known,
 * else every computer that can be reached or is remembered to hold one. One
 * that has left the account holds nothing to look for.
 */
function hostsToCheck(run: Run, startedOn: string | null): readonly string[] {
  const { reachableHostIds, knownHostIds } = run.deps;
  if (startedOn !== null) return [startedOn];
  const remembered = (
    useDoneWorktreeStore.getState().keptHostIdsByTaskId[run.request.taskId] ??
    []
  ).filter((id) => knownHostIds === null || knownHostIds.includes(id));
  return [...new Set([...reachableHostIds, ...remembered])];
}

function capitalizedName(taskName: string): string {
  return taskName.charAt(0).toUpperCase() + taskName.slice(1);
}

export async function runDoneWorktreeCleanup(
  request: DoneWorktreeRequest,
  deps: DoneWorktreeCleanupDeps,
): Promise<void> {
  const { taskId } = request;
  const marked = request.trigger === "marked";
  const filed = filedTask(taskId);
  const run: Run = {
    request,
    deps,
    taskName:
      filed === null || filed.title.length === 0
        ? "this task"
        : `"${filed.title}"`,
    tally: { removed: [], failed: [], uncertain: [] },
    removed: [],
    cancellations: doneWorktreeCancellations(taskId),
    lifetime: captureAccountWriteLifetime(),
  };
  // Marking looks on the computer the task was started on. Recorded before
  // anything is waited for, so a run that never finishes still shows the
  // worktree as kept; the computer answering that there is none clears it.
  const startedOn = marked ? (filed?.mainChatHostId ?? null) : null;
  if (startedOn !== null) setDoneWorktreeKept(taskId, startedOn, true);
  if (!(await confirmDone(request, deps.queryClient))) {
    if (!marked && stillWanted(run)) {
      toast.info(
        `Couldn't confirm that ${run.taskName} is done, so its worktree was kept`,
      );
    }
    return;
  }

  const hostIds = hostsToCheck(run, startedOn);
  const unreachable = hostIds.filter(
    (id) => !deps.reachableHostIds.includes(id),
  );
  const reads = await Promise.all(
    hostIds
      .filter((id) => !unreachable.includes(id))
      .map((hostId) => sweepHost(run, hostId)),
  );
  await settle(run, reads, unreachable);
}

/** Says what the sweep did and kept, then asks about the rest. */
async function settle(
  run: Run,
  reads: readonly HostRead[],
  unreachable: readonly string[],
): Promise<void> {
  const { taskId } = run.request;
  const asked = run.request.trigger === "asked";
  const found = reads.flatMap((read) => read.rows ?? []);
  const risky = found.filter(isRisky);
  const unchecked = reads.some(
    (read) => (read.rows === null && !read.unconfirmed) || read.missing > 0,
  );
  const unconfirmed = reads.some((read) => read.unconfirmed);
  const kept = keptIn(unreachable, found, unchecked);
  const message = keptMessage(run, kept);
  // Said before the question, which is then about what is left.
  reportDeletions(run, risky.length > 0 || message !== null);
  recordKept(taskId, reads, run.removed);
  sayKept(run, kept);
  if (unconfirmed && asked) couldNotConfirm(run);

  if (risky.length > 0) {
    await askAndRemove(run, risky);
    recordKept(taskId, reads, run.removed);
    return;
  }
  const nothingThere = found.every((row) => row.verdict === "not-owned");
  if (asked && !unconfirmed && message === null && nothingThere) {
    if (stillWanted(run)) {
      toast.info(`${capitalizedName(run.taskName)} has no worktree left`);
    }
  }
}

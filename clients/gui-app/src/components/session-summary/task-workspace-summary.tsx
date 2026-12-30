import { useMemo, type ReactNode } from "react";
import type { WorktreeBindingSelectorRow } from "@traycer/protocol/host/worktree-schemas";
import { useHostClientForHostId } from "@/hooks/host/use-host-client-for-host-id";
import {
  useRegisteredEpicLiveAgentIds,
  useRegisteredEpicLiveAgents,
} from "@/lib/epic-selectors";
import { useWorktreeListBindingsForEpicForClient } from "@/hooks/worktree/use-worktree-list-bindings-for-epic-query";
import { workspaceFolderName } from "@/lib/worktree/workspace-folder-name";
import { useTaskCreatePending } from "@/stores/home/pending-task";

/**
 * Where a task's agents work: each directory's folder, worktree and branch, as
 * the computers they run on list them. Nothing while none is listed.
 */
export function TaskWorkspaceSummary(props: {
  readonly epicId: string;
  /**
   * The computer to ask where this window knows none of the task's agents;
   * `null` for the selected one.
   */
  readonly hostId: string | null;
}): ReactNode {
  const agentHostIds = useTaskAgentHostIds(props.epicId);
  const hostIds = agentHostIds.length === 0 ? [props.hostId] : agentHostIds;
  return hostIds.map((hostId) => (
    <ComputerDirectories key={hostId} epicId={props.epicId} hostId={hostId} />
  ));
}

/** The computers the task's agents run on, while this window holds the task. */
function useTaskAgentHostIds(epicId: string): ReadonlyArray<string> {
  const agentIds = useRegisteredEpicLiveAgentIds(epicId);
  const refs = useMemo(
    () => [...(agentIds ?? [])].map((agentId) => ({ epicId, agentId })),
    [agentIds, epicId],
  );
  const agents = useRegisteredEpicLiveAgents(refs);
  return [...new Set(agents.flatMap((agent) => agent?.hostId ?? []))].sort();
}

function ComputerDirectories(props: {
  readonly epicId: string;
  readonly hostId: string | null;
}): ReactNode {
  const client = useHostClientForHostId(props.hostId);
  // A task whose create is unanswered is on no computer yet: nothing names it.
  const createPending = useTaskCreatePending(props.epicId);
  const rows = useWorktreeListBindingsForEpicForClient({
    client,
    epicId: props.epicId,
    enabled: !createPending,
  }).data?.rows;
  if (rows === undefined || rows.length === 0) return null;
  return (
    <div data-testid="task-workspace-summary" className="flex flex-col gap-2">
      {directories(rows).map((row) => {
        const worktree = worktreeName(row);
        return (
          <dl
            key={row.runningDir}
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-ui-xs"
          >
            <Line
              term="Folder"
              value={workspaceFolderName(row.workspacePath)}
            />
            {worktree === null ? null : (
              <Line term="Worktree" value={worktree} />
            )}
            {row.branch === null ? null : (
              <Line term="Branch" value={row.branch} />
            )}
          </dl>
        );
      })}
    </div>
  );
}

/**
 * `null` for a folder that is not a repository, and for one the computer has not
 * yet said how it is worked in: a task just sent lists no branch.
 */
function worktreeName(row: WorktreeBindingSelectorRow): string | null {
  if (!row.isGitRepo) return null;
  if (row.worktreePath !== null) return workspaceFolderName(row.worktreePath);
  return row.branch === null ? null : "Local checkout";
}

function Line(props: {
  readonly term: string;
  readonly value: string;
}): ReactNode {
  return (
    <>
      <dt className="text-muted-foreground">{props.term}</dt>
      <dd className="min-w-0 break-words text-foreground">{props.value}</dd>
    </>
  );
}

/** One row per directory an agent runs in, the main folder's first. */
function directories(
  rows: ReadonlyArray<WorktreeBindingSelectorRow>,
): ReadonlyArray<WorktreeBindingSelectorRow> {
  const byDirectory = new Map(rows.map((row) => [row.runningDir, row]));
  return [...byDirectory.values()].sort(
    (left, right) => Number(right.isPrimary) - Number(left.isPrimary),
  );
}

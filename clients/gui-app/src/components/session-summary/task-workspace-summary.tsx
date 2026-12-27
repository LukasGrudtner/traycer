import type { ReactNode } from "react";
import type { WorktreeBindingSelectorRow } from "@traycer/protocol/host/worktree-schemas";
import { useHostClientForHostId } from "@/hooks/host/use-host-client-for-host-id";
import { useWorktreeListBindingsForEpicForClient } from "@/hooks/worktree/use-worktree-list-bindings-for-epic-query";
import { workspaceFolderName } from "@/lib/worktree/workspace-folder-name";

/**
 * Where a task's agents work: each directory's folder, worktree and branch.
 * Nothing while the computer lists none.
 */
export function TaskWorkspaceSummary(props: {
  readonly epicId: string;
  /** The computer the task is on; `null` for the selected one. */
  readonly hostId: string | null;
}): ReactNode {
  const client = useHostClientForHostId(props.hostId);
  const rows = useWorktreeListBindingsForEpicForClient({
    client,
    epicId: props.epicId,
    enabled: true,
  }).data?.rows;
  if (rows === undefined || rows.length === 0) return null;
  return (
    <div data-testid="task-workspace-summary" className="flex flex-col gap-2">
      {directories(rows).map((row) => (
        <dl
          key={row.runningDir}
          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-ui-xs"
        >
          <Line term="Folder" value={workspaceFolderName(row.workspacePath)} />
          {row.isGitRepo ? (
            <Line
              term="Worktree"
              value={
                row.worktreePath === null
                  ? "Local checkout"
                  : workspaceFolderName(row.worktreePath)
              }
            />
          ) : null}
          {row.branch === null ? null : (
            <Line term="Branch" value={row.branch} />
          )}
        </dl>
      ))}
    </div>
  );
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

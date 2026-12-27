import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/** One task filed in a project: open it, or take it out of the project. */
export function ProjectTaskRow(props: {
  readonly title: string;
  /** Drawn before the title of a row that stands apart from the tasks. */
  readonly icon: ReactNode | null;
  /** Reported gone by the computers asked, so it cannot be opened. */
  readonly absent: boolean;
  readonly done: boolean;
  /** What the row says about the task's worktree, `null` for nothing. */
  readonly worktree: ReactNode | null;
  readonly onOpen: () => void;
  /** `null` where the project takes no changes. */
  readonly onRemove: (() => void) | null;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2">
      {props.absent ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 px-2 text-ui-sm text-muted-foreground">
          {props.icon}
          <span className="truncate">{props.title}</span>
          <span className="shrink-0 text-ui-xs">No longer available</span>
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="nav-row"
          className="min-w-0 flex-1"
          onClick={props.onOpen}
        >
          {props.icon}
          <span className="truncate">{props.title}</span>
          {props.done ? (
            <Badge variant="muted" size="xs">
              Done
            </Badge>
          ) : null}
        </Button>
      )}
      {props.worktree}
      {props.onRemove === null ? null : (
        <Button
          type="button"
          variant="muted"
          size="sm"
          onClick={props.onRemove}
        >
          Remove from project
        </Button>
      )}
    </li>
  );
}

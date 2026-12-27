import type { ReactNode } from "react";
import { Check, CircleAlert, X } from "lucide-react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { cn } from "@/lib/utils";
import { SIDE_STRIP_TASK_MARK_CLASS } from "./side-strip-tokens";
import type { TaskMark } from "./strip-project-states";

const MARK_LABEL: Readonly<Record<TaskMark, string>> = {
  "needs-input": "Needs input",
  failed: "Failed",
  completed: "Completed, not opened yet",
  seen: "Completed",
  running: "Running",
};

/** The mark alone, for a line that says its words itself. */
export function TaskMarkGlyph(props: { readonly mark: TaskMark }): ReactNode {
  switch (props.mark) {
    case "needs-input":
      // Filled, and dark on the amber in either theme.
      return (
        <CircleAlert
          aria-hidden
          className="size-4 fill-warning text-black [&>circle]:stroke-warning"
        />
      );
    case "failed":
      return (
        <X
          aria-hidden
          strokeWidth={2.5}
          className="size-3.5 text-destructive"
        />
      );
    case "completed":
    case "seen":
      return (
        <Check
          aria-hidden
          strokeWidth={2.5}
          className={cn(
            "size-3.5",
            props.mark === "completed"
              ? "text-success-foreground"
              : "text-muted-foreground",
          )}
        />
      );
    case "running":
      return (
        <AgentSpinningDots
          className={undefined}
          testId={undefined}
          variant="typing"
        />
      );
  }
}

/**
 * A row's mark in its own slot, so every name starts in one place. `null` is a
 * New Task draft, which keeps the slot empty.
 */
export function StripTaskMark(props: {
  readonly mark: TaskMark | null;
}): ReactNode {
  const { mark } = props;
  if (mark === null) {
    return <span aria-hidden className={SIDE_STRIP_TASK_MARK_CLASS} />;
  }
  return (
    <span
      role="img"
      aria-label={MARK_LABEL[mark]}
      data-testid="side-tab-mark"
      data-mark={mark}
      className={SIDE_STRIP_TASK_MARK_CLASS}
    >
      <TaskMarkGlyph mark={mark} />
    </span>
  );
}

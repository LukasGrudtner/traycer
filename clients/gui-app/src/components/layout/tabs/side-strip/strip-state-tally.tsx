import type { ReactNode } from "react";
import { SIDE_STRIP_STATE_TALLY_CLASS } from "./side-strip-tokens";
import type { StripStateTally, TaskMark } from "./strip-project-states";
import { TaskMarkGlyph } from "./strip-task-mark";

/**
 * What a folded project's header says of the tasks it hides: how many need
 * input, failed, completed and are running, each by the mark its rows carry. A
 * state none is in is left out, and a group with nothing to tell draws nothing.
 */
export function StripStateTallyMarks(props: {
  readonly tally: StripStateTally;
}): ReactNode {
  const { needsInput, failed, completed, running } = props.tally;
  const marks: ReadonlyArray<{
    readonly mark: TaskMark;
    readonly count: number;
    readonly text: string;
  }> = [
    {
      mark: "needs-input" as const,
      count: needsInput,
      text: needsInput === 1 ? "needs input" : "need input",
    },
    { mark: "failed" as const, count: failed, text: "failed" },
    { mark: "completed" as const, count: completed, text: "completed" },
    { mark: "running" as const, count: running, text: "running" },
  ].filter(({ count }) => count > 0);
  if (marks.length === 0) return null;
  return (
    <span
      role="img"
      data-testid="side-strip-project-tally"
      aria-label={marks
        .map(({ count, text }) => `${String(count)} ${text}`)
        .join(", ")}
      className={SIDE_STRIP_STATE_TALLY_CLASS}
    >
      {marks.map(({ mark, count }) => (
        <span key={mark} className="flex items-center gap-1">
          <TaskMarkGlyph mark={mark} />
          {count}
        </span>
      ))}
    </span>
  );
}

import type { ReactNode } from "react";
import { Check, X } from "lucide-react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { cn } from "@/lib/utils";
import { SIDE_STRIP_STATE_TALLY_CLASS } from "./side-strip-tokens";
import type { StripStateTally } from "./strip-project-states";

/**
 * What a project's header says of its tasks: how many need the person, failed,
 * finished and are working, each by the mark its rows carry. A state none is in
 * is left out, and a group of idle tasks draws nothing.
 */
export function StripStateTallyMarks(props: {
  readonly tally: StripStateTally;
}): ReactNode {
  const { needsYou, failed, done, working } = props.tally;
  const words = [
    { count: needsYou, text: needsYou === 1 ? "needs you" : "need you" },
    { count: failed, text: "failed" },
    { count: done, text: "finished" },
    { count: working, text: "working" },
  ].filter(({ count }) => count > 0);
  if (words.length === 0) return null;
  return (
    <span
      role="img"
      data-testid="side-strip-project-tally"
      aria-label={words
        .map(({ count, text }) => `${String(count)} ${text}`)
        .join(", ")}
      className={SIDE_STRIP_STATE_TALLY_CLASS}
    >
      <TallyMark count={needsYou} className="text-warning-foreground">
        <span className="size-1.5 rounded-full bg-warning" />
      </TallyMark>
      <TallyMark count={failed} className="text-destructive">
        <X className="size-3" />
      </TallyMark>
      <TallyMark count={done} className="text-success-foreground">
        <Check className="size-3" />
      </TallyMark>
      <TallyMark count={working} className="text-muted-foreground">
        <AgentSpinningDots
          className={undefined}
          testId={undefined}
          variant="dots"
          tone="muted"
        />
      </TallyMark>
    </span>
  );
}

function TallyMark(props: {
  readonly count: number;
  readonly className: string;
  readonly children: ReactNode;
}): ReactNode {
  if (props.count === 0) return null;
  return (
    <span className={cn("flex items-center gap-1", props.className)}>
      {props.children}
      {props.count}
    </span>
  );
}

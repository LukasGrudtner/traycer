import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  projectContextFoldLabel,
  type ProjectContextSplit,
} from "@/lib/projects/project-context-block";

/**
 * The project context inside a message an earlier build sent, folded to one row
 * until opened.
 */
export function ChatMessageProjectContext(props: {
  readonly context: ProjectContextSplit | null;
}): ReactNode {
  const [open, setOpen] = useState(false);
  if (props.context === null) return null;
  return (
    <div data-testid="message-project-context" className="mb-2 min-w-0">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="max-w-full min-w-0"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
        <span className="truncate">
          {projectContextFoldLabel(props.context.projectName)}
        </span>
      </Button>
      {open ? (
        <pre className="max-h-[40vh] overflow-y-auto font-mono text-ui-xs whitespace-pre-wrap wrap-anywhere text-muted-foreground">
          {props.context.text}
        </pre>
      ) : null}
    </div>
  );
}

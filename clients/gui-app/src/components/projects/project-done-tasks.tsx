import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

/** A project's done tasks, folded away until opened. */
export function ProjectDoneTasks(props: {
  readonly count: number;
  /** The tasks' rows. */
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
        Done
        <span className="text-muted-foreground">{props.count}</span>
      </Button>
      {open ? (
        <ul aria-label="Done tasks" className="space-y-0.5">
          {props.children}
        </ul>
      ) : null}
    </div>
  );
}

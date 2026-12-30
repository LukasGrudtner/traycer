import type { ReactNode } from "react";
import { useCanvasHostId } from "@/components/epic-canvas/hooks/use-canvas-host-id";
import type { SessionState } from "./session-state";
import { SessionSummarySection } from "./session-summary-view";
import { TaskRequestsSummary } from "./task-requests-summary";
import { TaskWorkspaceSummary } from "./task-workspace-summary";

/** The Session summary panel's body, on desktop and in the phone's task drawer. */
export function SessionSummaryPanel(props: {
  readonly epicId: string;
  /** `null` while the task's bots are not known. */
  readonly state: SessionState | null;
  readonly beforeOpen: (() => void) | null;
}): ReactNode {
  const hostId = useCanvasHostId();
  return (
    <SessionSummarySection state={props.state}>
      <TaskRequestsSummary
        taskId={props.epicId}
        place="section"
        hostId={hostId}
        beforeOpen={props.beforeOpen}
        whenUnknown={
          <p className="px-2 py-1.5 text-ui-xs text-muted-foreground">
            Your requests will show here.
          </p>
        }
      />
      <div className="px-2 py-1.5 empty:hidden">
        <TaskWorkspaceSummary epicId={props.epicId} hostId={hostId} />
      </div>
    </SessionSummarySection>
  );
}

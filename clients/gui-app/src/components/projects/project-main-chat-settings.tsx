import { useId, useState, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { useProjectComputerLabel } from "@/hooks/projects/use-project-computer-label";
import type { Project } from "@/lib/projects/project-model";
import { formatShortDate } from "@/lib/relative-time";
import { useProjectsStore } from "@/stores/projects/projects-store";

/**
 * The project's main chat settings. The switch saves as made; when and where
 * the chat was started is shown while there is one.
 */
export function ProjectMainChatSettings(props: {
  readonly project: Project;
}): ReactNode {
  const { project } = props;
  const { mainChat } = project;
  const computerLabel = useProjectComputerLabel();
  const [now] = useState(() => Date.now());
  const hintId = useId();

  return (
    <section
      aria-label="Main chat"
      className="space-y-3 border-t border-border/60 pt-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ui-sm">Start tasks automatically</p>
          <p id={hintId} className="text-ui-xs text-muted-foreground">
            The main chat&apos;s tasks begin on their own, up to 6 an hour. Off:
            each one waits for &quot;Start now&quot;.
          </p>
        </div>
        <Switch
          aria-label="Start tasks automatically"
          aria-describedby={hintId}
          checked={project.startTasksAutomatically}
          disabled={project.archived}
          onCheckedChange={(startTasksAutomatically) => {
            useProjectsStore.getState().setProjectStartTasksAutomatically({
              projectId: project.id,
              startTasksAutomatically,
              now: Date.now(),
            });
          }}
        />
      </div>
      {mainChat === null ? null : (
        <div>
          <p className="text-ui-sm">Main chat</p>
          <p className="text-ui-xs text-muted-foreground">
            {`Started ${formatShortDate(mainChat.startedAt, now)} on ${computerLabel(mainChat.hostId)}.`}
          </p>
        </div>
      )}
    </section>
  );
}

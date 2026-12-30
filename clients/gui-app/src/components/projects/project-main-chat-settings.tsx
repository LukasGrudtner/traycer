import { useId, useState, type ReactNode } from "react";
import { ProjectMainChatStartControls } from "@/components/projects/project-main-chat-card";
import { Button } from "@/components/ui/button";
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
  // Which chat a new one was asked to replace: the controls close by
  // themselves once another chat is the main one.
  const [replacedChatId, setReplacedChatId] = useState<string | null>(null);
  const replacing = mainChat !== null && replacedChatId === mainChat.chatId;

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
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-ui-sm">Main chat</p>
              <p className="text-ui-xs text-muted-foreground">
                {`Started ${formatShortDate(mainChat.startedAt, now)} on ${computerLabel(mainChat.hostId)}.`}
                {project.archived
                  ? null
                  : " Starting a new one keeps the old chat as an ordinary task."}
              </p>
            </div>
            {project.archived || replacing ? null : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setReplacedChatId(mainChat.chatId);
                }}
              >
                Start a new one
              </Button>
            )}
          </div>
          {project.archived || !replacing ? null : (
            <ProjectMainChatStartControls
              project={project}
              onCancel={() => {
                setReplacedChatId(null);
              }}
            />
          )}
        </div>
      )}
    </section>
  );
}

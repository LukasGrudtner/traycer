import { useState } from "react";
import { FileText, X } from "lucide-react";
import { ProjectContextPreviewDialog } from "@/components/projects/project-context-preview-dialog";
import { Button } from "@/components/ui/button";
import { PROJECT_CONTEXT_LABEL } from "@/lib/projects/project-context-block";
import type { Project } from "@/lib/projects/project-model";
import { leaveOutLandingDraftContext } from "@/stores/projects/landing-project-store";

/**
 * Says the first message will carry the project's context, shows it, and
 * leaves it out of this draft.
 */
export function LandingProjectContextChip(props: {
  readonly draftId: string;
  readonly project: Project;
}) {
  const [previewing, setPreviewing] = useState(false);
  return (
    <>
      <div
        data-testid="landing-project-context-chip"
        className="flex h-14 max-w-64 shrink-0 items-center gap-1 rounded-md border border-border/70 bg-foreground/5 px-1"
      >
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-0"
          onClick={() => setPreviewing(true)}
        >
          <FileText />
          <span className="truncate">{PROJECT_CONTEXT_LABEL}</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Leave out project context"
          onClick={() => leaveOutLandingDraftContext(props.draftId)}
        >
          <X />
        </Button>
      </div>
      <ProjectContextPreviewDialog
        project={props.project}
        unsavedEdits={false}
        open={previewing}
        onOpenChange={setPreviewing}
      />
    </>
  );
}

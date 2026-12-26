import { useId, useState, type ReactNode } from "react";
import { AgentSpinningDots } from "@/components/ui/agent-spinning-dots";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { UNSAVED_EDITS_NOT_INCLUDED } from "@/components/projects/project-draft";
import { useProjectExport } from "@/hooks/projects/use-project-export-mutation";
import type { Project } from "@/lib/projects/project-model";

/** "Export…" and the dialog that asks whether the task list goes with it. */
export function ProjectExportControl(props: {
  readonly project: Project;
  readonly unsavedEdits: boolean;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [includeTasks, setIncludeTasks] = useState(false);
  const exportProject = useProjectExport(props.project.id);
  const includeTasksId = useId();

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setIncludeTasks(false);
          setOpen(true);
        }}
      >
        Export…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Export project</DialogTitle>
            <DialogDescription>
              Save this project to a file you can import later.
              {props.unsavedEdits ? ` ${UNSAVED_EDITS_NOT_INCLUDED}` : null}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Checkbox
                id={includeTasksId}
                checked={includeTasks}
                onCheckedChange={(checked) => setIncludeTasks(checked === true)}
              />
              <Label htmlFor={includeTasksId}>Include the task list</Label>
            </div>
            <p className="text-ui-xs text-muted-foreground">
              The tasks only work with the account they belong to.
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={exportProject.isPending}
              onClick={() =>
                exportProject.mutate(
                  { project: props.project, includeTasks },
                  {
                    onSuccess: (saved) => {
                      if (saved !== null) setOpen(false);
                    },
                  },
                )
              }
            >
              {exportProject.isPending ? (
                <AgentSpinningDots
                  className={undefined}
                  testId="project-export-spinner"
                  variant={undefined}
                />
              ) : null}
              Export
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

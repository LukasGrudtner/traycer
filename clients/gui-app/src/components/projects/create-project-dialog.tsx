import { useRef, useState } from "react";
import { LABEL_COLORS } from "@/components/organization/label-colors";
import {
  ProjectFields,
  type ProjectFieldsValue,
} from "@/components/projects/project-fields";
import { ProjectImportInput } from "@/components/projects/project-import-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  normalizeProjectName,
  PROJECTS_MAX_COUNT,
} from "@/lib/projects/project-model";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
  useProjectsWritable,
} from "@/stores/projects/projects-store";

export function CreateProjectDialog(props: {
  /** The task to file in the new project; `null` for none. */
  readonly fileTaskId: string | null;
  readonly fileTaskTitle: string | null;
}) {
  const closeCreateProject = useProjectSurfaceStore(
    (state) => state.closeCreateProject,
  );
  const openProjectPage = useProjectSurfaceStore(
    (state) => state.openProjectPage,
  );
  const bindDraftId = useProjectSurfaceStore(
    (state) => state.createDialog?.bindDraftId ?? null,
  );
  const [fields, setFields] = useState<ProjectFieldsValue>({
    name: "",
    color: LABEL_COLORS[1].value,
    description: "",
  });
  const [refused, setRefused] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const nameUsable = normalizeProjectName(fields.name) !== null;
  const writable = useProjectsWritable();

  /** What the dialog was opened for, once there is a project to do it with. */
  function finish(projectId: string) {
    const filed =
      props.fileTaskId === null ||
      useProjectsStore.getState().fileTask({
        projectId,
        taskId: props.fileTaskId,
        title: props.fileTaskTitle ?? "",
        now: Date.now(),
      });
    closeCreateProject();
    if (bindDraftId === null) {
      // A filing that was not saved: the task list shows the task is not in it.
      openProjectPage(projectId, filed ? "knowledge" : "tasks");
    } else {
      setLandingDraftProject(bindDraftId, projectId);
    }
  }

  function create() {
    if (!nameUsable) return;
    const projectId = crypto.randomUUID();
    const now = Date.now();
    const saved = useProjectsStore.getState().createProject({
      projectId,
      name: fields.name,
      color: fields.color,
      description: fields.description.trim(),
      now,
    });
    // The dialog stays, with what was typed.
    if (!saved) return;
    if (selectProject(useProjectsStore.getState(), projectId) === null) {
      setRefused(true);
      return;
    }
    finish(projectId);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeCreateProject();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              Keep a product&apos;s tasks, folders and notes in one place.
            </DialogDescription>
          </DialogHeader>
          <ProjectFields value={fields} readOnly={false} onChange={setFields} />
          {refused ? (
            <p role="alert" className="text-ui-xs text-destructive">
              You can have up to {PROJECTS_MAX_COUNT} projects. Delete one to
              add another.
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              className="sm:mr-auto"
              disabled={!writable}
              onClick={() => importInput.current?.click()}
            >
              Import…
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={closeCreateProject}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!nameUsable || !writable}>
              Create project
            </Button>
          </DialogFooter>
        </form>
        <ProjectImportInput inputRef={importInput} onImported={finish} />
      </DialogContent>
    </Dialog>
  );
}

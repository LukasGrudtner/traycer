import { useRef, useState } from "react";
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
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";
import { setLandingDraftProject } from "@/stores/projects/landing-project-store";
import { TAB_COLORS } from "@/stores/tabs/tab-groups";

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
    color: TAB_COLORS[1].value,
    description: "",
  });
  const [refused, setRefused] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  const nameUsable = normalizeProjectName(fields.name) !== null;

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
    // Made from a Start page's picker, the project is that draft's and the
    // composer stays up.
    if (bindDraftId === null) {
      // Storage refused the filing: the task list shows the task is not in it.
      openProjectPage(projectId, filed ? "knowledge" : "tasks");
    } else {
      setLandingDraftProject(bindDraftId, projectId);
    }
  }

  function create() {
    if (!nameUsable) return;
    const projectId = crypto.randomUUID();
    const now = Date.now();
    useProjectsStore.getState().createProject({
      projectId,
      name: fields.name,
      color: fields.color,
      description: fields.description.trim(),
      now,
    });
    const state = useProjectsStore.getState();
    if (selectProject(state, projectId) === null) {
      // Short of the limit, storage refused it, and the store has said so.
      setRefused(state.projects.length >= PROJECTS_MAX_COUNT);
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
            <Button type="submit" disabled={!nameUsable}>
              Create project
            </Button>
          </DialogFooter>
        </form>
        <ProjectImportInput inputRef={importInput} onImported={finish} />
      </DialogContent>
    </Dialog>
  );
}

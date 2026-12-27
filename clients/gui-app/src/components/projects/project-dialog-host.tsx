import { CreateProjectDialog } from "@/components/projects/create-project-dialog";
import { DeleteProjectDialog } from "@/components/projects/delete-project-dialog";
import { ProjectPage } from "@/components/projects/project-page";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/** Draws the project dialogs that `useProjectSurfaceStore` asks for. */
export function ProjectDialogHost() {
  const page = useProjectSurfaceStore((state) => state.page);
  const createDialog = useProjectSurfaceStore((state) => state.createDialog);
  const deleteDialog = useProjectSurfaceStore((state) => state.deleteDialog);
  const project = useProjectsStore((state) =>
    page === null ? null : selectProject(state, page.projectId),
  );
  const projectToDelete = useProjectsStore((state) =>
    deleteDialog === null ? null : selectProject(state, deleteDialog.projectId),
  );
  return (
    <>
      {page === null || project === null ? null : (
        <ProjectPage key={project.id} project={project} request={page} />
      )}
      {createDialog === null ? null : (
        <CreateProjectDialog
          fileTaskId={createDialog.fileTaskId}
          fileTaskTitle={createDialog.fileTaskTitle}
        />
      )}
      {projectToDelete === null ? null : (
        <DeleteProjectDialog project={projectToDelete} />
      )}
    </>
  );
}

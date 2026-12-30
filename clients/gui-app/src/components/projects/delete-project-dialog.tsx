import { ConfirmDestructiveDialog } from "@/components/ui/confirm-destructive-dialog";
import { projectSectionKey } from "@/components/layout/tabs/side-strip/task-list-grouping";
import type { Project } from "@/lib/projects/project-model";
import { useSideTabStripStore } from "@/stores/layout/side-tab-strip-store";
import { releaseLandingDraftProjects } from "@/stores/projects/landing-project-store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

export function DeleteProjectDialog(props: { readonly project: Project }) {
  const { project } = props;
  const closeDeleteProject = useProjectSurfaceStore(
    (state) => state.closeDeleteProject,
  );

  return (
    <ConfirmDestructiveDialog
      open
      onOpenChange={(open) => {
        if (!open) closeDeleteProject();
      }}
      title={`Delete “${project.name}”?`}
      description="Its instructions and notes are deleted. Its tasks are kept."
      cascadeSummary={null}
      actionLabel="Delete"
      isPending={false}
      blockedReason={null}
      onConfirm={() => {
        const deleted = useProjectsStore
          .getState()
          .deleteProject({ projectId: project.id });
        closeDeleteProject();
        if (!deleted) return;
        // Said here: an emptied project list alone releases no draft.
        releaseLandingDraftProjects(new Set([project.id]));
        useSideTabStripStore
          .getState()
          .setSectionFolded(projectSectionKey(project.id), false);
        const surface = useProjectSurfaceStore.getState();
        if (surface.page?.projectId === project.id) surface.closeProjectPage();
      }}
    />
  );
}

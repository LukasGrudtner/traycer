import { Trash2 } from "lucide-react";
import {
  isProjectDraftDirty,
  type ProjectDraft,
} from "@/components/projects/project-draft";
import { ProjectDraftActions } from "@/components/projects/project-draft-actions";
import { ProjectExportControl } from "@/components/projects/project-export-control";
import { ProjectFields } from "@/components/projects/project-fields";
import { ProjectMainChatSettings } from "@/components/projects/project-main-chat-settings";
import { ProjectTaskDefaultsGroup } from "@/components/projects/project-task-defaults-group";
import { Button } from "@/components/ui/button";
import { useProjectLabelRename } from "@/hooks/projects/use-project-label-rename";
import {
  normalizeProjectName,
  type Project,
} from "@/lib/projects/project-model";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import { useProjectsStore } from "@/stores/projects/projects-store";

export function ProjectSettingsTab(props: {
  readonly project: Project;
  readonly draft: ProjectDraft | null;
  readonly onDraftChange: (draft: ProjectDraft | null) => void;
  /** Runs the action once any unsaved edit may be dropped. */
  readonly leave: (action: () => void) => void;
}) {
  const { project, draft } = props;
  const openDeleteProject = useProjectSurfaceStore(
    (state) => state.openDeleteProject,
  );
  const renameLabel = useProjectLabelRename();
  const values = draft?.kind === "settings" ? draft : project;

  return (
    <div className="max-w-md space-y-4">
      <ProjectFields
        value={{
          name: values.name,
          color: values.color,
          description: values.description,
        }}
        readOnly={project.archived}
        onChange={(value) =>
          props.onDraftChange({ kind: "settings", ...value })
        }
      />
      {project.archived ? null : (
        <ProjectDraftActions
          dirty={isProjectDraftDirty(project, draft)}
          canSave={normalizeProjectName(values.name) !== null}
          onSave={() => {
            const saved = useProjectsStore.getState().updateProject({
              projectId: project.id,
              name: values.name,
              color: values.color,
              description: values.description.trim(),
              now: Date.now(),
            });
            if (!saved) return;
            renameLabel(project);
            props.onDraftChange(null);
          }}
          onDiscard={() => props.onDraftChange(null)}
        />
      )}
      <ProjectTaskDefaultsGroup project={project} />
      <ProjectMainChatSettings project={project} />
      <div className="flex flex-wrap gap-2 border-t border-border/60 pt-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            props.leave(() => {
              useProjectsStore.getState().setProjectArchived({
                projectId: project.id,
                archived: !project.archived,
                now: Date.now(),
              });
            })
          }
        >
          {project.archived ? "Restore project" : "Archive project"}
        </Button>
        <ProjectExportControl
          project={project}
          unsavedEdits={isProjectDraftDirty(project, draft)}
        />
        <Button
          type="button"
          variant="destructive-ghost"
          size="sm"
          onClick={() => openDeleteProject(project.id)}
        >
          <Trash2 />
          Delete project
        </Button>
      </div>
    </div>
  );
}

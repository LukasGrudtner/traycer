import { useCallback } from "react";
import { useOrganization } from "@/hooks/organization/organization-context";
import { renameProjectLabel } from "@/lib/projects/project-labels";
import type { Project } from "@/lib/projects/project-model";
import {
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/**
 * Keeps the project's task label named and coloured as the project is. Call it
 * after a saved change with the project as it was before.
 */
export function useProjectLabelRename(): (before: Project) => void {
  const organization = useOrganization();
  return useCallback(
    (before: Project) => {
      const after = selectProject(useProjectsStore.getState(), before.id);
      if (after === null) return;
      void renameProjectLabel({ organization, before, after });
    },
    [organization],
  );
}

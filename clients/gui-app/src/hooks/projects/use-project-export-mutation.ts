import { useMutation } from "@tanstack/react-query";
import { useFileSaveHost } from "@/hooks/files/use-file-save-host";
import { useOpenSavedFile } from "@/hooks/files/use-open-saved-file";
import { safeFileStem } from "@/lib/artifacts/artifact-export";
import {
  hasSeparateDownloadRoute,
  saveBlobToDisk,
  type SavedFile,
} from "@/lib/files/save-blob-to-disk";
import { toastSavedFile } from "@/lib/files/saved-file-toast";
import type { Project } from "@/lib/projects/project-model";
import {
  PROJECT_FILE_SUFFIX,
  serializeProjectFile,
} from "@/lib/projects/project-transfer";
import { projectMutationKeys } from "@/lib/query-keys";
import { toastFromRunnerError } from "@/lib/runner-error-toast";

interface ProjectExportInput {
  readonly project: Project;
  readonly includeTasks: boolean;
}

/** Saves a project to a file; answers `null` when the save was dismissed. */
export function useProjectExport(projectId: string) {
  const fileSave = useFileSaveHost();
  const openSaved = useOpenSavedFile();
  return useMutation<SavedFile | null, Error, ProjectExportInput>({
    mutationKey: projectMutationKeys.exportProject(projectId),
    // Nothing here leaves the computer: being offline must not park it.
    networkMode: "always",
    mutationFn: ({ project, includeTasks }) =>
      saveBlobToDisk(
        new Blob([serializeProjectFile(project, includeTasks)], {
          type: "application/json",
        }),
        `${safeFileStem(project.name, "project")}${PROJECT_FILE_SUFFIX}`,
        fileSave,
      ),
    onSuccess: (saved) => {
      if (saved === null) return;
      toastSavedFile(
        saved,
        openSaved.mutate,
        fileSave,
        hasSeparateDownloadRoute(fileSave) ? "share" : "save",
      );
    },
    onError: (error) => {
      toastFromRunnerError(error, "Couldn't export this project.");
    },
  });
}

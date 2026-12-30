import type { ReactNode, RefObject } from "react";
import { toast } from "sonner";
import { PROJECTS_MAX_COUNT } from "@/lib/projects/project-model";
import {
  PROJECT_FILE_SUFFIX,
  readProjectFile,
} from "@/lib/projects/project-transfer";
import { toastFromRunnerError } from "@/lib/runner-error-toast";
import {
  projectsWritable,
  selectProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

const IMPORT_FAILED = "Couldn't import this project.";

/**
 * The file picker behind "Import…": click `inputRef` to open it. Render it
 * where it stays mounted while the picker is up, outside any menu or popover
 * that closes on the pick.
 */
export function ProjectImportInput(props: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onImported: (projectId: string) => void;
}): ReactNode {
  const { inputRef, onImported } = props;
  return (
    <input
      ref={inputRef}
      type="file"
      accept={`${PROJECT_FILE_SUFFIX},.json`}
      className="hidden"
      aria-label="Project file"
      data-testid="project-import-input"
      onChange={(event) => {
        const file = event.target.files?.[0];
        // Cleared, so picking the same file again is a change too.
        event.target.value = "";
        if (file === undefined) return;
        importFile(file, onImported).catch((error: unknown) => {
          toastFromRunnerError(error, IMPORT_FAILED);
        });
      }}
    />
  );
}

/** A refused file, or one over the project limit, creates nothing. */
async function importFile(
  file: File,
  onImported: (projectId: string) => void,
): Promise<void> {
  const reading = await readProjectFile(file);
  if (reading.kind === "refused") {
    toast.error(reading.message);
    return;
  }
  // The picker and the read take long enough for the account to change.
  if (!projectsWritable()) {
    toast.error(IMPORT_FAILED);
    return;
  }
  const projectId = crypto.randomUUID();
  const saved = useProjectsStore.getState().importProject({
    projectId,
    noteIds: reading.project.notes.map(() => crypto.randomUUID()),
    project: reading.project,
    now: Date.now(),
  });
  if (!saved) return;
  if (selectProject(useProjectsStore.getState(), projectId) === null) {
    toast.error(
      `You can have up to ${PROJECTS_MAX_COUNT} projects. Delete one to import another.`,
    );
    return;
  }
  onImported(projectId);
}

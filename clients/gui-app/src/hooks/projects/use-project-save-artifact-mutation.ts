import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { serializeArtifactMarkdown } from "@/lib/artifacts/artifact-export";
import { sliceWholeCodePoints } from "@/lib/chat/content-block-text";
import {
  ArtifactBodyUnavailableError,
  holdArtifactBody,
  type ArtifactBodyHold,
} from "@/lib/epic-replica-reads";
import {
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
} from "@/lib/projects/project-model";
import { projectMutationKeys } from "@/lib/query-keys";
import { toastFromRunnerError } from "@/lib/runner-error-toast";
import { progressToast } from "@/lib/toast/progress-toast";
import { useOpenEpicHandle } from "@/providers/use-open-epic-handle";
import type { OpenEpicStoreHandle } from "@/stores/epics/open-epic/store";
import { useProjectSurfaceStore } from "@/stores/projects/project-surface-store";
import {
  selectTaskProject,
  useProjectsStore,
} from "@/stores/projects/projects-store";

/** How long a save waits for an artifact's body before it gives up. */
export const SAVE_ARTIFACT_BODY_WAIT_LIMIT_MS = 10_000;

/**
 * Holds the artifact's body, or gives up after the wait limit. A body that
 * arrives after that is released as soon as it does.
 */
function holdArtifactBodyWithinLimit(
  epicHandle: OpenEpicStoreHandle,
  artifactId: string,
): Promise<ArtifactBodyHold> {
  return new Promise((resolve, reject) => {
    let gaveUp = false;
    const limit = setTimeout(() => {
      gaveUp = true;
      reject(new ArtifactBodyUnavailableError(artifactId));
    }, SAVE_ARTIFACT_BODY_WAIT_LIMIT_MS);
    holdArtifactBody(epicHandle, artifactId, "immediate").then(
      (hold) => {
        clearTimeout(limit);
        if (gaveUp) hold.release();
        else resolve(hold);
      },
      (error: unknown) => {
        clearTimeout(limit);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * Reads the artifact's body as Markdown, showing progress while it waits and
 * giving up after the wait limit.
 */
async function readArtifactMarkdown(
  epicHandle: OpenEpicStoreHandle,
  artifactId: string,
  title: string,
): Promise<string> {
  // The menu has closed, so this is all that says a save is under way.
  const progress = progressToast(`Saving “${title}” to the project`, {
    duration: Infinity,
  });
  try {
    const hold = await holdArtifactBodyWithinLimit(epicHandle, artifactId);
    try {
      return serializeArtifactMarkdown(hold.fragment);
    } finally {
      hold.release();
    }
  } finally {
    // Dismissed, not updated in place: an outcome that reused the id
    // would keep the progress toast's lifetime and spinner.
    toast.dismiss(progress);
  }
}

/**
 * Copies an artifact's title and body into a note of the project its task is
 * filed in, cut to a note's limits. Mutates with the artifact's title.
 */
export function useProjectSaveArtifact(epicId: string, artifactId: string) {
  const epicHandle = useOpenEpicHandle();
  return useMutation<string, Error, string>({
    mutationKey: projectMutationKeys.saveArtifact(epicId, artifactId),
    // The read is off this task's own session: the browser being offline must
    // not park the save until it is back.
    networkMode: "always",
    mutationFn: (title) => readArtifactMarkdown(epicHandle, artifactId, title),
    onSuccess: (markdown, title) => {
      addNote(epicId, title, markdown);
    },
    onError: (error, title) => {
      if (error instanceof ArtifactBodyUnavailableError) {
        toast.error(`“${title}” is still loading.`);
        return;
      }
      toastFromRunnerError(error, "Failed to save to project");
    },
  });
}

function addNote(epicId: string, title: string, markdown: string): void {
  const store = useProjectsStore.getState();
  // Read here, not at the press: the task can have moved while the body loaded.
  const project = selectTaskProject(store, epicId);
  if (project === null || project.archived) {
    toast.error("This task is no longer in an active project.");
    return;
  }
  // The store refuses a note over the limit without saying so.
  if (project.notes.length >= PROJECT_NOTES_MAX_COUNT) {
    toast.error(
      `“${project.name}” already has ${PROJECT_NOTES_MAX_COUNT} notes. Delete one first.`,
    );
    return;
  }
  const noteTitle = sliceWholeCodePoints(title, PROJECT_NOTE_TITLE_MAX_LENGTH);
  const body = sliceWholeCodePoints(markdown, PROJECT_NOTE_BODY_MAX_LENGTH);
  const noteId = crypto.randomUUID();
  const saved = store.upsertProjectNote({
    projectId: project.id,
    noteId,
    title: noteTitle,
    body,
    includeInNewTasks: false,
    source: { taskId: epicId, artifactTitle: noteTitle },
    now: Date.now(),
  });
  if (!saved) return;
  toast.success(`Saved to ${project.name}`, {
    description:
      body.length < markdown.length
        ? `The note was cut to ${PROJECT_NOTE_BODY_MAX_LENGTH.toLocaleString()} characters.`
        : undefined,
    action: {
      label: "Open",
      onClick: () => {
        useProjectSurfaceStore.getState().openProjectNote(project.id, noteId);
      },
    },
  });
}

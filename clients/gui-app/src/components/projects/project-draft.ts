import type { Project } from "@/lib/projects/project-model";

export interface ProjectNoteDraft {
  readonly kind: "note";
  readonly noteId: string;
  readonly title: string;
  readonly body: string;
  readonly includeInNewTasks: boolean;
}

/** The one unsaved edit of an open project page; `null` while there is none. */
export type ProjectDraft =
  | { readonly kind: "instructions"; readonly body: string }
  | ProjectNoteDraft
  | {
      readonly kind: "settings";
      readonly name: string;
      readonly color: string;
      readonly description: string;
    };

/** Said where a file is built from the saved project during such an edit. */
export const UNSAVED_EDITS_NOT_INCLUDED = "Unsaved edits are not included.";

/** Whether leaving would lose something the project does not hold. */
export function isProjectDraftDirty(
  project: Project,
  draft: ProjectDraft | null,
): boolean {
  if (draft === null || project.archived) return false;
  switch (draft.kind) {
    case "instructions":
      return draft.body !== project.instructions;
    case "note": {
      const note = project.notes.find((entry) => entry.id === draft.noteId);
      return (
        note !== undefined &&
        (note.title !== draft.title ||
          note.body !== draft.body ||
          note.includeInNewTasks !== draft.includeInNewTasks)
      );
    }
    case "settings":
      return (
        draft.name !== project.name ||
        draft.color !== project.color ||
        draft.description !== project.description
      );
  }
}

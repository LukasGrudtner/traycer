import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { createJSONStorage } from "zustand/middleware";
import { basePersistOptions, projectsKey } from "@/lib/persist";
import {
  accountPreferenceRecordsHeld,
  accountPreferenceStorage,
  boundAccountPreferences,
  installedAccountPreferences,
  subscribeAccountPreferences,
} from "@/lib/persist/preference-storage";
import {
  persistRouted,
  projectRoutedStore,
} from "@/lib/persist/routed-persist";
import {
  parseProjectsState,
  type Project,
  type ProjectsState,
} from "@/lib/projects/project-model";
import {
  addProjectFolders,
  createProject,
  deleteProject,
  fileTask,
  removeProjectFolder,
  removeProjectNote,
  renameFiledTask,
  reorderProjects,
  setProjectArchived,
  setProjectDefaults,
  setProjectInstructions,
  unfileTask,
  updateProject,
  upsertProjectNote,
  type AddProjectFoldersInput,
  type CreateProjectInput,
  type DeleteProjectInput,
  type FileTaskInput,
  type RemoveProjectFolderInput,
  type RemoveProjectNoteInput,
  type RenameFiledTaskInput,
  type ReorderProjectsInput,
  type SetProjectArchivedInput,
  type SetProjectDefaultsInput,
  type SetProjectInstructionsInput,
  type UnfileTaskInput,
  type UpdateProjectInput,
  type UpsertProjectNoteInput,
} from "@/lib/projects/project-operations";
import {
  importProject,
  type ImportProjectInput,
} from "@/lib/projects/project-transfer";

interface ProjectsStoreState extends ProjectsState {
  readonly createProject: (input: CreateProjectInput) => void;
  readonly importProject: (input: ImportProjectInput) => void;
  readonly updateProject: (input: UpdateProjectInput) => void;
  readonly setProjectArchived: (input: SetProjectArchivedInput) => void;
  readonly deleteProject: (input: DeleteProjectInput) => void;
  readonly reorderProjects: (input: ReorderProjectsInput) => void;
  readonly addProjectFolders: (input: AddProjectFoldersInput) => void;
  readonly removeProjectFolder: (input: RemoveProjectFolderInput) => void;
  readonly setProjectInstructions: (input: SetProjectInstructionsInput) => void;
  readonly upsertProjectNote: (input: UpsertProjectNoteInput) => void;
  readonly removeProjectNote: (input: RemoveProjectNoteInput) => void;
  readonly setProjectDefaults: (input: SetProjectDefaultsInput) => void;
  readonly fileTask: (input: FileTaskInput) => void;
  readonly unfileTask: (input: UnfileTaskInput) => void;
  readonly renameFiledTask: (input: RenameFiledTaskInput) => void;
}

/**
 * Whether the list held here is the current account's, so a change may be
 * written. On the desktop it is not between signing in and the account's
 * records arriving, nor while main answers defaults for records it cannot
 * read: the list is empty then, and a change made over it would replace the
 * stored one.
 */
export function projectsWritable(): boolean {
  return (
    (boundAccountPreferences()?.accountId ?? null) ===
      installedAccountPreferences() && !accountPreferenceRecordsHeld()
  );
}

export function useProjectsWritable(): boolean {
  return useSyncExternalStore(subscribeAccountPreferences, projectsWritable);
}

export const useProjectsStore = create<ProjectsStoreState>()(
  persistRouted(
    (set, get, api) => {
      // Every change comes through here. A refused one, or one that changes
      // nothing, must not reach storage.
      const apply = <Input>(
        operation: (state: ProjectsState, input: Input) => ProjectsState,
        input: Input,
      ): void => {
        if (!projectsWritable()) return;
        const current = get();
        const next = operation(current, input);
        if (next !== current) set({ projects: next.projects });
      };
      return {
        projects: [],
        createProject: (input) => {
          apply(createProject, input);
        },
        importProject: (input) => {
          const before = get().projects;
          try {
            apply(importProject, input);
          } catch (error) {
            // The store takes a change before writing it, and the write of a
            // whole project can be refused for space. Put the list back to
            // what is stored, without writing.
            projectRoutedStore(api.persist.getOptions().name ?? "", () =>
              set({ projects: before }),
            );
            throw error;
          }
        },
        updateProject: (input) => {
          apply(updateProject, input);
        },
        setProjectArchived: (input) => {
          apply(setProjectArchived, input);
        },
        deleteProject: (input) => {
          apply(deleteProject, input);
        },
        reorderProjects: (input) => {
          apply(reorderProjects, input);
        },
        addProjectFolders: (input) => {
          apply(addProjectFolders, input);
        },
        removeProjectFolder: (input) => {
          apply(removeProjectFolder, input);
        },
        setProjectInstructions: (input) => {
          apply(setProjectInstructions, input);
        },
        upsertProjectNote: (input) => {
          apply(upsertProjectNote, input);
        },
        removeProjectNote: (input) => {
          apply(removeProjectNote, input);
        },
        setProjectDefaults: (input) => {
          apply(setProjectDefaults, input);
        },
        fileTask: (input) => {
          apply(fileTask, input);
        },
        unfileTask: (input) => {
          apply(unfileTask, input);
        },
        renameFiledTask: (input) => {
          apply(renameFiledTask, input);
        },
      };
    },
    {
      ...basePersistOptions(projectsKey(null)),
      storage: createJSONStorage(() => accountPreferenceStorage),
      partialize: (state) => ({ projects: state.projects }),
      // Stored data is validated on every load, whatever wrote it.
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...parseProjectsState(persistedState),
      }),
    },
  ),
);

// Another window's write to a bucket kept in Local Storage: every bucket on
// the web, the signed-out one on the desktop, whose account buckets are heard
// through the account preference edge. The name is read at each event because
// signing in or out renames the store. A `null` key is another window clearing
// all of Local Storage.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (
      event.key !== null &&
      event.key !== useProjectsStore.persist.getOptions().name
    ) {
      return;
    }
    void useProjectsStore.persist.rehydrate();
  });
}

/**
 * A filter of the project list that answers the same array for as long as the
 * projects in it are the same, so it is safe as a store selector.
 */
function stableProjectFilter(
  keeps: (project: Project) => boolean,
): (state: ProjectsState) => readonly Project[] {
  let source: readonly Project[] | null = null;
  let result: readonly Project[] = [];
  return (state) => {
    if (state.projects === source) return result;
    source = state.projects;
    const next = source.filter(keeps);
    if (
      next.length !== result.length ||
      next.some((project, index) => project !== result[index])
    ) {
      result = next;
    }
    return result;
  };
}

export const selectActiveProjects = stableProjectFilter(
  (project) => !project.archived,
);

export const selectArchivedProjects = stableProjectFilter(
  (project) => project.archived,
);

export function selectProject(
  state: ProjectsState,
  projectId: string,
): Project | null {
  return state.projects.find((project) => project.id === projectId) ?? null;
}

/** The project a task is filed in, or `null`. */
export function selectTaskProject(
  state: ProjectsState,
  taskId: string,
): Project | null {
  return (
    state.projects.find((project) =>
      project.tasks.some((task) => task.taskId === taskId),
    ) ?? null
  );
}

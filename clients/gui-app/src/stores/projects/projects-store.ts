import { useSyncExternalStore } from "react";
import { toast } from "sonner";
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
  fileStartedTask,
  fileTask,
  forgetProjectMainChat,
  removeProjectFolder,
  removeProjectNote,
  renameFiledTask,
  reorderProjects,
  setProjectArchived,
  setProjectDefaults,
  setProjectInstructions,
  setProjectLabel,
  setProjectMainChat,
  setProjectStartTasksAutomatically,
  unfileTask,
  updateProject,
  upsertProjectNote,
  type AddProjectFoldersInput,
  type CreateProjectInput,
  type DeleteProjectInput,
  type FileTaskInput,
  type ForgetProjectMainChatInput,
  type RemoveProjectFolderInput,
  type RemoveProjectNoteInput,
  type RenameFiledTaskInput,
  type ReorderProjectsInput,
  type SetProjectArchivedInput,
  type SetProjectDefaultsInput,
  type SetProjectInstructionsInput,
  type SetProjectMainChatInput,
  type SetProjectStartTasksAutomaticallyInput,
  type SetProjectLabelInput,
  type UnfileTaskInput,
  type UpdateProjectInput,
  type UpsertProjectNoteInput,
} from "@/lib/projects/project-operations";
import {
  importProject,
  type ImportProjectInput,
} from "@/lib/projects/project-transfer";

/**
 * Each action answers `false` when the change is not held: the list is not the
 * current account's yet, or storage refused it. A refusal is told to the person,
 * except by `renameFiledTask`: it follows the task's title, and is not a change
 * they made. `setProjectMainChat` also answers `false` when the project did not
 * take the chat.
 */
interface ProjectsStoreState extends ProjectsState {
  readonly createProject: (input: CreateProjectInput) => boolean;
  readonly importProject: (input: ImportProjectInput) => boolean;
  readonly updateProject: (input: UpdateProjectInput) => boolean;
  readonly setProjectArchived: (input: SetProjectArchivedInput) => boolean;
  readonly deleteProject: (input: DeleteProjectInput) => boolean;
  readonly reorderProjects: (input: ReorderProjectsInput) => boolean;
  readonly addProjectFolders: (input: AddProjectFoldersInput) => boolean;
  readonly removeProjectFolder: (input: RemoveProjectFolderInput) => boolean;
  readonly setProjectInstructions: (
    input: SetProjectInstructionsInput,
  ) => boolean;
  readonly upsertProjectNote: (input: UpsertProjectNoteInput) => boolean;
  readonly removeProjectNote: (input: RemoveProjectNoteInput) => boolean;
  readonly setProjectDefaults: (input: SetProjectDefaultsInput) => boolean;
  readonly fileTask: (input: FileTaskInput) => boolean;
  readonly fileStartedTask: (input: FileTaskInput) => boolean;
  readonly setProjectLabel: (input: SetProjectLabelInput) => boolean;
  readonly unfileTask: (input: UnfileTaskInput) => boolean;
  readonly renameFiledTask: (input: RenameFiledTaskInput) => boolean;
  readonly setProjectMainChat: (input: SetProjectMainChatInput) => boolean;
  readonly forgetProjectMainChat: (
    input: ForgetProjectMainChatInput,
  ) => boolean;
  readonly setProjectStartTasksAutomatically: (
    input: SetProjectStartTasksAutomaticallyInput,
  ) => boolean;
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

const WRITE_REFUSED_TOAST_ID = "projects-write-refused";

export const useProjectsStore = create<ProjectsStoreState>()(
  persistRouted(
    (set, get, api) => {
      // Every change comes through here. A refused one, or one that changes
      // nothing, must not reach storage.
      const write = <Input>(
        operation: (state: ProjectsState, input: Input) => ProjectsState,
        input: Input,
      ): boolean => {
        if (!projectsWritable()) return false;
        const current = get();
        const next = operation(current, input);
        if (next === current) return true;
        try {
          set({ projects: next.projects });
          return true;
        } catch (error) {
          // Local Storage refuses a write with a `DOMException`.
          if (!(error instanceof DOMException)) throw error;
          // The store takes a change before writing it. Put the list back to
          // what is stored, without writing.
          projectRoutedStore(api.persist.getOptions().name ?? "", () =>
            set({ projects: current.projects }),
          );
          return false;
        }
      };
      const apply = <Input>(
        operation: (state: ProjectsState, input: Input) => ProjectsState,
        input: Input,
      ): boolean => {
        const saved = write(operation, input);
        if (!saved && projectsWritable()) {
          toast.error("Couldn't save your project changes.", {
            id: WRITE_REFUSED_TOAST_ID,
            description:
              "Traycer's storage on this device is full. Delete notes or projects you no longer need, then try again.",
          });
        }
        return saved;
      };
      return {
        projects: [],
        createProject: (input) => apply(createProject, input),
        importProject: (input) => apply(importProject, input),
        updateProject: (input) => apply(updateProject, input),
        setProjectArchived: (input) => apply(setProjectArchived, input),
        deleteProject: (input) => apply(deleteProject, input),
        reorderProjects: (input) => apply(reorderProjects, input),
        addProjectFolders: (input) => apply(addProjectFolders, input),
        removeProjectFolder: (input) => apply(removeProjectFolder, input),
        setProjectInstructions: (input) => apply(setProjectInstructions, input),
        upsertProjectNote: (input) => apply(upsertProjectNote, input),
        removeProjectNote: (input) => apply(removeProjectNote, input),
        setProjectDefaults: (input) => apply(setProjectDefaults, input),
        fileTask: (input) => apply(fileTask, input),
        fileStartedTask: (input) => {
          if (!apply(fileStartedTask, input)) return false;
          // A project at its task limit keeps everything as it was.
          return (
            selectProject(get(), input.projectId)?.tasks.some(
              (task) => task.taskId === input.taskId && task.startedByMainChat,
            ) === true
          );
        },
        setProjectLabel: (input) => apply(setProjectLabel, input),
        unfileTask: (input) => apply(unfileTask, input),
        renameFiledTask: (input) => write(renameFiledTask, input),
        setProjectMainChat: (input) => {
          if (!apply(setProjectMainChat, input)) return false;
          const taken = selectProject(get(), input.projectId)?.mainChat;
          return (
            taken?.taskId === input.mainChat.taskId &&
            taken.chatId === input.mainChat.chatId &&
            taken.hostId === input.mainChat.hostId
          );
        },
        forgetProjectMainChat: (input) => apply(forgetProjectMainChat, input),
        setProjectStartTasksAutomatically: (input) =>
          apply(setProjectStartTasksAutomatically, input),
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

/** The active project whose recorded main chat this is, or `null`. */
export function selectMainChatProject(
  state: ProjectsState,
  chatId: string,
  hostId: string,
): Project | null {
  return (
    state.projects.find(
      (project) =>
        !project.archived &&
        project.mainChat?.chatId === chatId &&
        project.mainChat.hostId === hostId,
    ) ?? null
  );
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

/**
 * {@link selectTaskProject} unless that project is archived. A task's project
 * context is offered and sent only while it is filed in such a project.
 */
export function selectActiveTaskProject(
  state: ProjectsState,
  taskId: string,
): Project | null {
  const project = selectTaskProject(state, taskId);
  return project === null || project.archived ? null : project;
}

import { create } from "zustand";

export type ProjectPageTab =
  | "tasks"
  | "knowledge"
  | "repositories"
  | "settings";

export interface ProjectPageRequest {
  readonly projectId: string;
  readonly tab: ProjectPageTab;
  /** The note to open; `null` leaves the page's own selection as it is. */
  readonly noteId: string | null;
}

/** The task to file in the project once it is created; both `null` for none. */
interface CreateProjectRequest {
  readonly fileTaskId: string | null;
  readonly fileTaskTitle: string | null;
  /**
   * The Start page draft to make the new project's, staying on the composer;
   * `null` opens the project's page instead.
   */
  readonly bindDraftId: string | null;
}

interface DeleteProjectRequest {
  readonly projectId: string;
}

interface NewProjectTaskRequest {
  readonly projectId: string;
  readonly requestId: string;
}

interface ProjectSurfaceStoreState {
  readonly page: ProjectPageRequest | null;
  readonly createDialog: CreateProjectRequest | null;
  readonly deleteDialog: DeleteProjectRequest | null;
  readonly newTaskRequest: NewProjectTaskRequest | null;
  readonly openProjectPage: (projectId: string, tab: ProjectPageTab) => void;
  /** Opens the project's page on one of its notes. */
  readonly openProjectNote: (projectId: string, noteId: string) => void;
  readonly closeProjectPage: () => void;
  readonly openCreateProject: (request: CreateProjectRequest) => void;
  readonly closeCreateProject: () => void;
  readonly openDeleteProject: (projectId: string) => void;
  readonly closeDeleteProject: () => void;
  readonly requestNewTask: (projectId: string, requestId: string) => void;
  /** Clears only the request it names, so a newer one is not lost. */
  readonly clearNewTaskRequest: (requestId: string) => void;
}

/** What one surface asks another to show. Never persisted. */
export const useProjectSurfaceStore = create<ProjectSurfaceStoreState>()(
  (set, get) => ({
    page: null,
    createDialog: null,
    deleteDialog: null,
    newTaskRequest: null,
    openProjectPage: (projectId, tab) => {
      set({ page: { projectId, tab, noteId: null } });
    },
    openProjectNote: (projectId, noteId) => {
      set({ page: { projectId, tab: "knowledge", noteId } });
    },
    closeProjectPage: () => {
      set({ page: null });
    },
    openCreateProject: (request) => {
      set({ createDialog: request });
    },
    closeCreateProject: () => {
      set({ createDialog: null });
    },
    openDeleteProject: (projectId) => {
      set({ deleteDialog: { projectId } });
    },
    closeDeleteProject: () => {
      set({ deleteDialog: null });
    },
    requestNewTask: (projectId, requestId) => {
      set({ newTaskRequest: { projectId, requestId } });
    },
    clearNewTaskRequest: (requestId) => {
      if (get().newTaskRequest?.requestId !== requestId) return;
      set({ newTaskRequest: null });
    },
  }),
);

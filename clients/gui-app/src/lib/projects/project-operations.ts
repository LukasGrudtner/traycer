import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_FOLDERS_MAX_COUNT,
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_TASKS_MAX_COUNT,
  PROJECTS_MAX_COUNT,
  isProjectColor,
  mainChatAmong,
  normalizeProjectDefaults,
  normalizeProjectName,
  projectFolderKey,
  type Project,
  type ProjectFolder,
  type ProjectMainChat,
  type ProjectNote,
  type ProjectTaskDefaults,
  type ProjectsState,
} from "@/lib/projects/project-model";

// Every operation returns the state it was given when nothing changes, which
// includes a change it refuses for a limit or an unusable value.

export interface CreateProjectInput {
  readonly projectId: string;
  readonly name: string;
  readonly color: string;
  readonly description: string;
  readonly now: number;
}

export interface UpdateProjectInput {
  readonly projectId: string;
  readonly name: string;
  readonly color: string;
  readonly description: string;
  readonly now: number;
}

export interface SetProjectArchivedInput {
  readonly projectId: string;
  readonly archived: boolean;
  readonly now: number;
}

export interface DeleteProjectInput {
  readonly projectId: string;
}

export interface ReorderProjectsInput {
  readonly projectIds: readonly string[];
}

export interface AddProjectFoldersInput {
  readonly projectId: string;
  readonly folders: readonly ProjectFolder[];
  readonly now: number;
}

export interface RemoveProjectFolderInput {
  readonly projectId: string;
  readonly hostId: string;
  readonly workspacePath: string;
  readonly now: number;
}

export interface SetProjectInstructionsInput {
  readonly projectId: string;
  readonly instructions: string;
  readonly now: number;
}

export interface UpsertProjectNoteInput {
  readonly projectId: string;
  readonly noteId: string;
  readonly title: string;
  readonly body: string;
  readonly includeInNewTasks: boolean;
  /** Kept only when this creates the note. */
  readonly source: ProjectNote["source"];
  readonly now: number;
}

export interface RemoveProjectNoteInput {
  readonly projectId: string;
  readonly noteId: string;
  readonly now: number;
}

export interface SetProjectDefaultsInput {
  readonly projectId: string;
  readonly defaults: ProjectTaskDefaults | null;
  readonly now: number;
}

export interface FileTaskInput {
  readonly projectId: string;
  readonly taskId: string;
  readonly title: string;
  readonly now: number;
}

export interface UnfileTaskInput {
  readonly taskId: string;
  readonly now: number;
}

export interface RenameFiledTaskInput {
  readonly taskId: string;
  readonly title: string;
  readonly now: number;
}

export interface SetProjectMainChatInput {
  readonly projectId: string;
  readonly mainChat: ProjectMainChat;
  /** What its task is filed under. */
  readonly title: string;
  readonly now: number;
}

export interface SetProjectLabelInput {
  readonly projectId: string;
  readonly labelId: string;
  readonly now: number;
}

export interface ForgetProjectMainChatInput {
  readonly taskId: string;
  /** `null` when the whole task is gone. */
  readonly chatId: string | null;
  /** The host it is gone from, or `null` for every host. */
  readonly hostId: string | null;
  readonly now: number;
}

export interface SetProjectStartTasksAutomaticallyInput {
  readonly projectId: string;
  readonly startTasksAutomatically: boolean;
  readonly now: number;
}

export function createProject(
  state: ProjectsState,
  input: CreateProjectInput,
): ProjectsState {
  const name = normalizeProjectName(input.name);
  if (
    name === null ||
    !isProjectColor(input.color) ||
    input.description.length > PROJECT_DESCRIPTION_MAX_LENGTH ||
    state.projects.length >= PROJECTS_MAX_COUNT ||
    state.projects.some((project) => project.id === input.projectId)
  ) {
    return state;
  }
  const project: Project = {
    id: input.projectId,
    name,
    color: input.color,
    description: input.description,
    archived: false,
    createdAt: input.now,
    updatedAt: input.now,
    folders: [],
    instructions: "",
    notes: [],
    tasks: [],
    defaults: null,
    mainChat: null,
    startTasksAutomatically: true,
    labelId: null,
  };
  return { projects: [...state.projects, project] };
}

export function updateProject(
  state: ProjectsState,
  input: UpdateProjectInput,
): ProjectsState {
  const name = normalizeProjectName(input.name);
  if (
    name === null ||
    !isProjectColor(input.color) ||
    input.description.length > PROJECT_DESCRIPTION_MAX_LENGTH
  ) {
    return state;
  }
  return changeProject(state, input.projectId, input.now, (project) =>
    project.name === name &&
    project.color === input.color &&
    project.description === input.description
      ? project
      : {
          ...project,
          name,
          color: input.color,
          description: input.description,
        },
  );
}

export function setProjectArchived(
  state: ProjectsState,
  input: SetProjectArchivedInput,
): ProjectsState {
  return changeProject(state, input.projectId, input.now, (project) =>
    project.archived === input.archived
      ? project
      : { ...project, archived: input.archived },
  );
}

export function deleteProject(
  state: ProjectsState,
  input: DeleteProjectInput,
): ProjectsState {
  return withProjects(
    state,
    state.projects.filter((project) => project.id !== input.projectId),
  );
}

/**
 * The listed projects first, in the listed order; the rest after them in the
 * order they had.
 */
export function reorderProjects(
  state: ProjectsState,
  input: ReorderProjectsInput,
): ProjectsState {
  const unplaced = new Map(
    state.projects.map((project) => [project.id, project]),
  );
  const listed = input.projectIds.flatMap((projectId) => {
    const project = unplaced.get(projectId);
    if (project === undefined) return [];
    unplaced.delete(projectId);
    return [project];
  });
  return withProjects(state, [...listed, ...unplaced.values()]);
}

export function addProjectFolders(
  state: ProjectsState,
  input: AddProjectFoldersInput,
): ProjectsState {
  return changeProject(state, input.projectId, input.now, (project) => {
    const known = new Set(
      project.folders.map((folder) =>
        projectFolderKey(folder.hostId, folder.workspacePath),
      ),
    );
    const added = input.folders.filter((folder) => {
      const key = projectFolderKey(folder.hostId, folder.workspacePath);
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
    if (
      added.length === 0 ||
      project.folders.length + added.length > PROJECT_FOLDERS_MAX_COUNT
    ) {
      return project;
    }
    return { ...project, folders: [...project.folders, ...added] };
  });
}

export function removeProjectFolder(
  state: ProjectsState,
  input: RemoveProjectFolderInput,
): ProjectsState {
  return changeProject(state, input.projectId, input.now, (project) => {
    const folders = project.folders.filter(
      (folder) =>
        folder.hostId !== input.hostId ||
        folder.workspacePath !== input.workspacePath,
    );
    return folders.length === project.folders.length
      ? project
      : {
          ...project,
          folders,
          defaults: normalizeProjectDefaults(project.defaults, folders),
        };
  });
}

export function setProjectInstructions(
  state: ProjectsState,
  input: SetProjectInstructionsInput,
): ProjectsState {
  if (input.instructions.length > PROJECT_INSTRUCTIONS_MAX_LENGTH) return state;
  return changeProject(state, input.projectId, input.now, (project) =>
    project.instructions === input.instructions
      ? project
      : { ...project, instructions: input.instructions },
  );
}

/** A note with a new id goes last; a known one keeps its place. */
export function upsertProjectNote(
  state: ProjectsState,
  input: UpsertProjectNoteInput,
): ProjectsState {
  if (
    input.title.length > PROJECT_NOTE_TITLE_MAX_LENGTH ||
    input.body.length > PROJECT_NOTE_BODY_MAX_LENGTH
  ) {
    return state;
  }
  const note = {
    id: input.noteId,
    title: input.title,
    body: input.body,
    includeInNewTasks: input.includeInNewTasks,
    updatedAt: input.now,
  };
  return changeProject(state, input.projectId, input.now, (project) => {
    const existing = project.notes.find((entry) => entry.id === note.id);
    if (existing === undefined) {
      return project.notes.length >= PROJECT_NOTES_MAX_COUNT ||
        (input.source !== null &&
          input.source.artifactTitle.length > PROJECT_NOTE_TITLE_MAX_LENGTH)
        ? project
        : {
            ...project,
            notes: [...project.notes, { ...note, source: input.source }],
          };
    }
    if (
      existing.title === note.title &&
      existing.body === note.body &&
      existing.includeInNewTasks === note.includeInNewTasks
    ) {
      return project;
    }
    return {
      ...project,
      notes: project.notes.map((entry) =>
        entry === existing ? { ...note, source: existing.source } : entry,
      ),
    };
  });
}

export function removeProjectNote(
  state: ProjectsState,
  input: RemoveProjectNoteInput,
): ProjectsState {
  return changeProject(state, input.projectId, input.now, (project) => {
    const notes = project.notes.filter((note) => note.id !== input.noteId);
    return notes.length === project.notes.length
      ? project
      : { ...project, notes };
  });
}

export function setProjectDefaults(
  state: ProjectsState,
  input: SetProjectDefaultsInput,
): ProjectsState {
  return changeProject(state, input.projectId, input.now, (project) => {
    const defaults = normalizeProjectDefaults(input.defaults, project.folders);
    // Both sides are normalized, so equal defaults serialize alike.
    return JSON.stringify(defaults) === JSON.stringify(project.defaults)
      ? project
      : { ...project, defaults };
  });
}

/**
 * Filing moves a task out of any other project. Filing it where it already is
 * only refreshes its title.
 */
export function fileTask(
  state: ProjectsState,
  input: FileTaskInput,
): ProjectsState {
  const target = state.projects.find(
    (project) => project.id === input.projectId,
  );
  if (target === undefined) return state;
  if (target.tasks.some((task) => task.taskId === input.taskId)) {
    return renameFiledTask(state, input);
  }
  if (target.tasks.length >= PROJECT_TASKS_MAX_COUNT) return state;
  // Moving a task does not change who started it.
  const startedByMainChat = state.projects.some((project) =>
    project.tasks.some(
      (task) => task.taskId === input.taskId && task.startedByMainChat,
    ),
  );
  const unfiled = unfileTask(state, input);
  return changeProject(unfiled, input.projectId, input.now, (project) => ({
    ...project,
    tasks: [
      ...project.tasks,
      {
        taskId: input.taskId,
        title: input.title,
        addedAt: input.now,
        startedByMainChat,
      },
    ],
  }));
}

/** {@link fileTask}, recording that the project's main chat started the task. */
export function fileStartedTask(
  state: ProjectsState,
  input: FileTaskInput,
): ProjectsState {
  return changeProject(
    fileTask(state, input),
    input.projectId,
    input.now,
    (project) =>
      project.tasks.some(
        (task) => task.taskId === input.taskId && !task.startedByMainChat,
      )
        ? {
            ...project,
            tasks: project.tasks.map((task) =>
              task.taskId === input.taskId
                ? { ...task, startedByMainChat: true }
                : task,
            ),
          }
        : project,
  );
}

export function unfileTask(
  state: ProjectsState,
  input: UnfileTaskInput,
): ProjectsState {
  return changeProjectHolding(state, input.taskId, input.now, (project) => {
    const tasks = project.tasks.filter((task) => task.taskId !== input.taskId);
    return {
      ...project,
      tasks,
      mainChat: mainChatAmong(project.mainChat, tasks),
    };
  });
}

export function renameFiledTask(
  state: ProjectsState,
  input: RenameFiledTaskInput,
): ProjectsState {
  return changeProjectHolding(state, input.taskId, input.now, (project) =>
    project.tasks.some(
      (task) => task.taskId === input.taskId && task.title !== input.title,
    )
      ? {
          ...project,
          tasks: project.tasks.map((task) =>
            task.taskId === input.taskId
              ? { ...task, title: input.title }
              : task,
          ),
        }
      : project,
  );
}

/**
 * Files the chat's task in the project and makes the chat its main one, in
 * place of any it had. The earlier chat's task stays filed.
 */
export function setProjectMainChat(
  state: ProjectsState,
  input: SetProjectMainChatInput,
): ProjectsState {
  const { taskId, chatId, hostId, startedAt } = input.mainChat;
  const filed = fileTask(state, {
    projectId: input.projectId,
    taskId,
    title: input.title,
    now: input.now,
  });
  return changeProject(filed, input.projectId, input.now, (project) => {
    const current = project.mainChat;
    const unchanged =
      current !== null &&
      current.taskId === taskId &&
      current.chatId === chatId &&
      current.hostId === hostId &&
      current.startedAt === startedAt;
    return unchanged || mainChatAmong(input.mainChat, project.tasks) === null
      ? project
      : { ...project, mainChat: input.mainChat };
  });
}

/** Remembers the task label that stands for the project. */
export function setProjectLabel(
  state: ProjectsState,
  input: SetProjectLabelInput,
): ProjectsState {
  return changeProject(state, input.projectId, input.now, (project) =>
    project.labelId === input.labelId
      ? project
      : { ...project, labelId: input.labelId },
  );
}

/** For a main chat that was deleted. Its task, if it remains, stays filed. */
export function forgetProjectMainChat(
  state: ProjectsState,
  input: ForgetProjectMainChatInput,
): ProjectsState {
  return changeProjectHolding(state, input.taskId, input.now, (project) => {
    const { mainChat } = project;
    return mainChat !== null &&
      mainChat.taskId === input.taskId &&
      (input.chatId === null || mainChat.chatId === input.chatId) &&
      (input.hostId === null || mainChat.hostId === input.hostId)
      ? { ...project, mainChat: null }
      : project;
  });
}

export function setProjectStartTasksAutomatically(
  state: ProjectsState,
  input: SetProjectStartTasksAutomaticallyInput,
): ProjectsState {
  return changeProject(state, input.projectId, input.now, (project) =>
    project.startTasksAutomatically === input.startTasksAutomatically
      ? project
      : {
          ...project,
          startTasksAutomatically: input.startTasksAutomatically,
        },
  );
}

/** `change` answers the project it was given when it has nothing to do. */
function changeProject(
  state: ProjectsState,
  projectId: string,
  now: number,
  change: (project: Project) => Project,
): ProjectsState {
  return withProjects(
    state,
    state.projects.map((project) => {
      if (project.id !== projectId) return project;
      const next = change(project);
      return next === project ? project : { ...next, updatedAt: now };
    }),
  );
}

function changeProjectHolding(
  state: ProjectsState,
  taskId: string,
  now: number,
  change: (project: Project) => Project,
): ProjectsState {
  const holder = state.projects.find((project) =>
    project.tasks.some((task) => task.taskId === taskId),
  );
  return holder === undefined
    ? state
    : changeProject(state, holder.id, now, change);
}

function withProjects(
  state: ProjectsState,
  projects: readonly Project[],
): ProjectsState {
  const unchanged =
    projects.length === state.projects.length &&
    projects.every((project, index) => project === state.projects[index]);
  return unchanged ? state : { projects };
}

import {
  guiHarnessIdSchema,
  type GuiHarnessId,
} from "@traycer/protocol/host/agent/shared";
import { organizationColorSchema } from "@traycer/protocol/host/organization/schemas";
import {
  worktreeFolderIntentSchema,
  type WorktreeFolderIntent,
} from "@traycer/protocol/host/worktree-schemas";
import {
  permissionModeSchema,
  type PermissionMode,
} from "@traycer/protocol/persistence/epic/foundation";
import { isRecord } from "@/lib/editor/prosemirror-json";
import { folderIntentForMemory } from "@/stores/worktree/worktree-intent-memory-persisted";

interface ProjectRepository {
  readonly owner: string;
  readonly repo: string;
}

export interface ProjectFolder {
  readonly hostId: string;
  readonly workspacePath: string;
  readonly name: string;
  readonly repo: ProjectRepository | null;
}

/** The task artifact a note was saved from. */
interface ProjectNoteSource {
  readonly taskId: string;
  readonly artifactTitle: string;
}

export interface ProjectNote {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly includeInNewTasks: boolean;
  readonly updatedAt: number;
  /** `null` for a note written by hand. Set when the note is created. */
  readonly source: ProjectNoteSource | null;
}

export interface ProjectTask {
  readonly taskId: string;
  readonly title: string;
  readonly addedAt: number;
  readonly startedByMainChat: boolean;
}

/** The one chat where the person talks about the project. */
export interface ProjectMainChat {
  readonly taskId: string;
  readonly chatId: string;
  readonly hostId: string;
  readonly startedAt: number;
}

/**
 * What a new task in a project starts with. A `null` member, or a folder with
 * no entry, leaves that choice to the composer's last used one.
 */
export interface ProjectTaskDefaults {
  readonly harnessId: GuiHarnessId | null;
  readonly model: string | null;
  readonly reasoningEffort: string | null;
  readonly permissionMode: PermissionMode | null;
  /** Keyed by `projectFolderKey`, only for folders the project holds. */
  readonly worktreeByFolderKey: Readonly<Record<string, WorktreeFolderIntent>>;
}

export interface Project {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly description: string;
  readonly archived: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly folders: readonly ProjectFolder[];
  readonly instructions: string;
  readonly notes: readonly ProjectNote[];
  readonly tasks: readonly ProjectTask[];
  /** `null` when every choice is the composer's last used one. */
  readonly defaults: ProjectTaskDefaults | null;
  /** Its task is always one of `tasks`. */
  readonly mainChat: ProjectMainChat | null;
  /** Whether the tasks the main chat asks for begin on their own. */
  readonly startTasksAutomatically: boolean;
  /** The task label that stands for this project, once one does. */
  readonly labelId: string | null;
}

/** Array order is display order. A task is filed in at most one project. */
export interface ProjectsState {
  readonly projects: readonly Project[];
}

export const PROJECT_NAME_MAX_LENGTH = 80;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 500;
export const PROJECTS_MAX_COUNT = 200;
export const PROJECT_FOLDERS_MAX_COUNT = 20;
export const PROJECT_INSTRUCTIONS_MAX_LENGTH = 20_000;
export const PROJECT_NOTES_MAX_COUNT = 50;
export const PROJECT_NOTE_TITLE_MAX_LENGTH = 120;
export const PROJECT_NOTE_BODY_MAX_LENGTH = 20_000;
export const PROJECT_TASKS_MAX_COUNT = 2_000;

/** The name as it is stored, or `null` for one that cannot be. */
export function normalizeProjectName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= PROJECT_NAME_MAX_LENGTH
    ? trimmed
    : null;
}

/** Whether `color` is a `#rrggbb` colour. */
export function isProjectColor(color: string): boolean {
  return organizationColorSchema.safeParse(color).success;
}

export function projectFolderKey(
  hostId: string,
  workspacePath: string,
): string {
  return JSON.stringify([hostId, workspacePath]);
}

/** The distinct repositories of the project's folders, in folder order. */
export function projectRepositories(
  project: Project,
): readonly ProjectRepository[] {
  return distinctBy(
    project.folders.flatMap((folder) =>
      folder.repo === null ? [] : [folder.repo],
    ),
    (repo) => JSON.stringify([repo.owner, repo.repo]),
  );
}

/**
 * Defaults as a project with `folders` holds them: a malformed member reads as
 * `null`, worktree choices are kept for those folders only and without script
 * overrides, and `null` answers for defaults that choose nothing.
 */
export function normalizeProjectDefaults(
  raw: unknown,
  folders: readonly ProjectFolder[],
): ProjectTaskDefaults | null {
  if (!isRecord(raw)) return null;
  const harnessId = guiHarnessIdSchema.safeParse(raw.harnessId);
  const permissionMode = permissionModeSchema.safeParse(raw.permissionMode);
  const defaults: ProjectTaskDefaults = {
    harnessId: harnessId.success ? harnessId.data : null,
    model: isId(raw.model) ? raw.model : null,
    reasoningEffort: isId(raw.reasoningEffort) ? raw.reasoningEffort : null,
    permissionMode: permissionMode.success ? permissionMode.data : null,
    worktreeByFolderKey: parseWorktreeChoices(raw.worktreeByFolderKey, folders),
  };
  const choosesNothing =
    defaults.harnessId === null &&
    defaults.model === null &&
    defaults.reasoningEffort === null &&
    defaults.permissionMode === null &&
    Object.keys(defaults.worktreeByFolderKey).length === 0;
  return choosesNothing ? null : defaults;
}

/** `mainChat` while its task is one of `tasks`, else `null`. */
export function mainChatAmong(
  mainChat: ProjectMainChat | null,
  tasks: readonly ProjectTask[],
): ProjectMainChat | null {
  return mainChat !== null &&
    tasks.some((task) => task.taskId === mainChat.taskId)
    ? mainChat
    : null;
}

/**
 * Stored data read field by field. A field with an empty value falls back to
 * it; anything else malformed or over a limit is dropped with the entry that
 * holds it. A list over its limit keeps its first entries.
 */
export function parseProjectsState(raw: unknown): ProjectsState {
  if (!isRecord(raw)) return { projects: [] };
  const projects = distinctBy(
    parseList(raw.projects, parseProject),
    (project) => project.id,
  ).slice(0, PROJECTS_MAX_COUNT);
  // The first project holding a task keeps it.
  const filed = new Set<string>();
  return {
    projects: projects.map((project) => {
      const tasks = project.tasks.filter((task) => !filed.has(task.taskId));
      for (const task of tasks) filed.add(task.taskId);
      return tasks.length === project.tasks.length
        ? project
        : {
            ...project,
            tasks,
            mainChat: mainChatAmong(project.mainChat, tasks),
          };
    }),
  };
}

/** One stored or imported project, or `null` for one that cannot be read. */
export function parseProject(raw: unknown): Project | null {
  if (!isRecord(raw)) return null;
  const { id, color, createdAt, updatedAt } = raw;
  const name =
    typeof raw.name === "string" ? normalizeProjectName(raw.name) : null;
  if (
    !isId(id) ||
    name === null ||
    typeof color !== "string" ||
    !isProjectColor(color) ||
    !isTimestamp(createdAt) ||
    !isTimestamp(updatedAt)
  ) {
    return null;
  }
  const folders = distinctBy(parseList(raw.folders, parseFolder), (folder) =>
    projectFolderKey(folder.hostId, folder.workspacePath),
  ).slice(0, PROJECT_FOLDERS_MAX_COUNT);
  const tasks = distinctBy(
    parseList(raw.tasks, parseTask),
    (task) => task.taskId,
  ).slice(0, PROJECT_TASKS_MAX_COUNT);
  return {
    id,
    name,
    color,
    description: parseText(raw.description, PROJECT_DESCRIPTION_MAX_LENGTH),
    archived: raw.archived === true,
    createdAt,
    updatedAt,
    folders,
    instructions: parseText(raw.instructions, PROJECT_INSTRUCTIONS_MAX_LENGTH),
    notes: distinctBy(parseList(raw.notes, parseNote), (note) => note.id).slice(
      0,
      PROJECT_NOTES_MAX_COUNT,
    ),
    tasks,
    defaults: normalizeProjectDefaults(raw.defaults, folders),
    mainChat: mainChatAmong(parseMainChat(raw.mainChat), tasks),
    startTasksAutomatically: raw.startTasksAutomatically !== false,
    labelId: isId(raw.labelId) ? raw.labelId : null,
  };
}

function parseFolder(raw: unknown): ProjectFolder | null {
  if (!isRecord(raw)) return null;
  const { hostId, workspacePath, name } = raw;
  if (!isId(hostId) || !isId(workspacePath) || typeof name !== "string") {
    return null;
  }
  return { hostId, workspacePath, name, repo: parseRepository(raw.repo) };
}

function parseRepository(raw: unknown): ProjectRepository | null {
  if (!isRecord(raw)) return null;
  const { owner, repo } = raw;
  return isId(owner) && isId(repo) ? { owner, repo } : null;
}

function parseNote(raw: unknown): ProjectNote | null {
  if (!isRecord(raw)) return null;
  const { id, title, body, includeInNewTasks, updatedAt } = raw;
  if (
    !isId(id) ||
    typeof title !== "string" ||
    title.length > PROJECT_NOTE_TITLE_MAX_LENGTH ||
    typeof body !== "string" ||
    body.length > PROJECT_NOTE_BODY_MAX_LENGTH ||
    typeof includeInNewTasks !== "boolean" ||
    !isTimestamp(updatedAt)
  ) {
    return null;
  }
  const source = parseNoteSource(raw.source);
  return { id, title, body, includeInNewTasks, updatedAt, source };
}

function parseNoteSource(raw: unknown): ProjectNoteSource | null {
  if (!isRecord(raw)) return null;
  const { taskId, artifactTitle } = raw;
  return isId(taskId) &&
    typeof artifactTitle === "string" &&
    artifactTitle.length <= PROJECT_NOTE_TITLE_MAX_LENGTH
    ? { taskId, artifactTitle }
    : null;
}

/** In folder order. A choice recorded for another path is dropped. */
function parseWorktreeChoices(
  raw: unknown,
  folders: readonly ProjectFolder[],
): Readonly<Record<string, WorktreeFolderIntent>> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    folders.flatMap((folder) => {
      const key = projectFolderKey(folder.hostId, folder.workspacePath);
      const parsed = worktreeFolderIntentSchema.safeParse(raw[key]);
      return parsed.success &&
        parsed.data.workspacePath === folder.workspacePath
        ? [[key, folderIntentForMemory(parsed.data)]]
        : [];
    }),
  );
}

function parseTask(raw: unknown): ProjectTask | null {
  if (!isRecord(raw)) return null;
  const { taskId, title, addedAt } = raw;
  if (!isId(taskId) || typeof title !== "string" || !isTimestamp(addedAt)) {
    return null;
  }
  return {
    taskId,
    title,
    addedAt,
    startedByMainChat: raw.startedByMainChat === true,
  };
}

function parseMainChat(raw: unknown): ProjectMainChat | null {
  if (!isRecord(raw)) return null;
  const { taskId, chatId, hostId, startedAt } = raw;
  return isId(taskId) && isId(chatId) && isId(hostId) && isTimestamp(startedAt)
    ? { taskId, chatId, hostId, startedAt }
    : null;
}

function parseList<T>(raw: unknown, parse: (entry: unknown) => T | null): T[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry: unknown) => {
    const parsed = parse(entry);
    return parsed === null ? [] : [parsed];
  });
}

function parseText(raw: unknown, maxLength: number): string {
  return typeof raw === "string" && raw.length <= maxLength ? raw : "";
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function distinctBy<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item);
    if (!byKey.has(key)) byKey.set(key, item);
  }
  return [...byKey.values()];
}

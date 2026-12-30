import { sliceWholeCodePoints } from "@/lib/chat/content-block-text";
import { isRecord } from "@/lib/editor/prosemirror-json";
import {
  normalizeProjectDefaults,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  PROJECT_TASKS_MAX_COUNT,
  PROJECTS_MAX_COUNT,
  parseProject,
  type Project,
  type ProjectsState,
} from "@/lib/projects/project-model";

const PROJECT_FILE_FORMAT = "traycer-project";
const PROJECT_FILE_VERSION = 1;

export const PROJECT_FILE_SUFFIX = ".traycer-project.json";

/** Every text the model bounds, all full: a note has a title, body and source. */
const BOUNDED_TEXT_LENGTH =
  PROJECT_NAME_MAX_LENGTH +
  PROJECT_DESCRIPTION_MAX_LENGTH +
  PROJECT_INSTRUCTIONS_MAX_LENGTH +
  PROJECT_NOTES_MAX_COUNT *
    (2 * PROJECT_NOTE_TITLE_MAX_LENGTH + PROJECT_NOTE_BODY_MAX_LENGTH);

/**
 * About 4 MiB. A character of text is at most three bytes in JSON, control
 * characters aside. Task titles, folders and defaults have no length limit:
 * 512 bytes for each task the model holds leaves them room.
 */
export const PROJECT_FILE_MAX_BYTES =
  3 * BOUNDED_TEXT_LENGTH + 512 * PROJECT_TASKS_MAX_COUNT;

type ProjectFileReading =
  | { readonly kind: "read"; readonly project: Project }
  | { readonly kind: "refused"; readonly message: string };

export interface ImportProjectInput {
  readonly projectId: string;
  /** One for each note of `project`, in order. */
  readonly noteIds: readonly string[];
  /** A project read from a file. */
  readonly project: Project;
  readonly now: number;
}

/**
 * The file a project is exported as. Task ids only open for the account they
 * belong to, so the list is left out unless asked for. The main chat and the
 * project's label are never written.
 */
export function serializeProjectFile(
  project: Project,
  includeTasks: boolean,
): string {
  return `${JSON.stringify(
    {
      format: PROJECT_FILE_FORMAT,
      version: PROJECT_FILE_VERSION,
      project: {
        ...project,
        tasks: includeTasks ? project.tasks : [],
        mainChat: undefined,
        labelId: undefined,
      },
    },
    null,
    2,
  )}\n`;
}

/**
 * The project in a file, read by the same rules as a stored one. The size is
 * checked before anything of the file is read.
 */
export async function readProjectFile(file: Blob): Promise<ProjectFileReading> {
  if (file.size > PROJECT_FILE_MAX_BYTES) {
    return refused("This file is too large to be a project file.");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    return refused("This file couldn't be read. It may be damaged.");
  }
  if (!isRecord(raw) || raw.format !== PROJECT_FILE_FORMAT) {
    return refused("This isn't a Traycer project file.");
  }
  if (raw.version !== PROJECT_FILE_VERSION) {
    return refused("This version of Traycer can't open this project file.");
  }
  const project = parseProject(raw.project);
  return project === null
    ? refused("This project file is damaged and can't be imported.")
    : { kind: "read", project };
}

/**
 * Adds the file's project as a new one, last in the list. A task already filed
 * here stays where it is, and the file does not choose the permission mode new
 * tasks start with. Answers the state it was given at the project limit.
 */
export function importProject(
  state: ProjectsState,
  input: ImportProjectInput,
): ProjectsState {
  if (state.projects.length >= PROJECTS_MAX_COUNT) return state;
  const filed = new Set(
    state.projects.flatMap((project) =>
      project.tasks.map((task) => task.taskId),
    ),
  );
  const project: Project = {
    ...input.project,
    id: input.projectId,
    name: importedName(
      input.project.name,
      new Set(state.projects.map((existing) => existing.name)),
    ),
    archived: false,
    mainChat: null,
    labelId: null,
    createdAt: input.now,
    updatedAt: input.now,
    notes: input.project.notes.map((note, index) => ({
      ...note,
      id: input.noteIds[index],
    })),
    tasks: input.project.tasks.filter((task) => !filed.has(task.taskId)),
    defaults: normalizeProjectDefaults(
      { ...input.project.defaults, permissionMode: null },
      input.project.folders,
    ),
  };
  return { projects: [...state.projects, project] };
}

/** `name`, or the first " (imported)" form of it that no project has. */
function importedName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  for (let attempt = 1; ; attempt += 1) {
    const suffix =
      attempt === 1 ? " (imported)" : ` (imported ${attempt.toString()})`;
    const stem = sliceWholeCodePoints(
      name,
      PROJECT_NAME_MAX_LENGTH - suffix.length,
    ).trimEnd();
    const candidate = `${stem}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function refused(message: string): ProjectFileReading {
  return { kind: "refused", message };
}

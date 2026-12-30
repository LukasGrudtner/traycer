import { describe, expect, it, vi } from "vitest";
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  PROJECT_TASKS_MAX_COUNT,
  PROJECTS_MAX_COUNT,
  projectFolderKey,
  type Project,
  type ProjectsState,
  type ProjectTaskDefaults,
} from "@/lib/projects/project-model";
import {
  importProject,
  PROJECT_FILE_MAX_BYTES,
  readProjectFile,
  serializeProjectFile,
} from "@/lib/projects/project-transfer";
import { projectFixture, taskFixtures } from "./project-fixtures";

const NOW = 5_000;
const WORK = "/work/traycer";
const WORKTREE_CHOICES: ProjectTaskDefaults["worktreeByFolderKey"] = {
  [projectFolderKey("host-a", WORK)]: {
    kind: "local",
    workspacePath: WORK,
    repoIdentifier: { owner: "traycerai", repo: "traycer" },
    isPrimary: true,
  },
};

const SOURCE = projectFixture({
  name: "Release",
  description: "Ship it",
  createdAt: 10,
  updatedAt: 20,
  folders: [
    {
      hostId: "host-a",
      workspacePath: WORK,
      name: "traycer",
      repo: { owner: "traycerai", repo: "traycer" },
    },
    {
      hostId: "host-elsewhere",
      workspacePath: "/srv/site",
      name: "site",
      repo: null,
    },
  ],
  instructions: "Keep it short.",
  notes: [
    {
      id: "note-a",
      title: "Checklist",
      body: "Tag, then publish.",
      includeInNewTasks: true,
      updatedAt: 15,
      source: { taskId: "task-0", artifactTitle: "Plan" },
    },
    {
      id: "note-b",
      title: "By hand",
      body: "",
      includeInNewTasks: false,
      updatedAt: 16,
      source: null,
    },
  ],
  tasks: taskFixtures(2),
  defaults: {
    harnessId: "claude",
    model: "opus",
    reasoningEffort: "high",
    permissionMode: "supervised",
    worktreeByFolderKey: WORKTREE_CHOICES,
  },
});

const WITH_MAIN_CHAT = {
  ...SOURCE,
  tasks: [{ ...taskFixtures(1)[0], startedByMainChat: true }],
  mainChat: {
    taskId: "task-0",
    chatId: "chat-main",
    hostId: "host-a",
    startedAt: 7,
  },
  startTasksAutomatically: false,
  labelId: "label-a",
};

function fileOf(value: unknown): Blob {
  return new Blob([JSON.stringify(value)]);
}

async function projectIn(file: Blob): Promise<Project> {
  const reading = await readProjectFile(file);
  if (reading.kind !== "read") throw new Error(reading.message);
  return reading.project;
}

function importInto(state: ProjectsState, project: Project): ProjectsState {
  return importProject(state, {
    projectId: "imported",
    noteIds: project.notes.map((_, index) => `new-note-${index}`),
    project,
    now: NOW,
  });
}

function importedInto(state: ProjectsState, project: Project): Project {
  const added = importInto(state, project).projects.at(-1);
  if (added === undefined) throw new Error("nothing was imported");
  return added;
}

function named(names: readonly string[]): ProjectsState {
  return {
    projects: names.map((name, index) =>
      projectFixture({ id: `existing-${index}`, name }),
    ),
  };
}

describe("a project file", () => {
  it.each([
    { includeTasks: true, tasks: SOURCE.tasks },
    { includeTasks: false, tasks: [] },
  ])(
    "brings the project back under new ids, with the task list: $includeTasks",
    async ({ includeTasks, tasks }) => {
      const file = new Blob([serializeProjectFile(SOURCE, includeTasks)]);

      const imported = importedInto({ projects: [] }, await projectIn(file));

      expect(imported).toEqual({
        ...SOURCE,
        id: "imported",
        createdAt: NOW,
        updatedAt: NOW,
        tasks,
        notes: SOURCE.notes.map((note, index) => ({
          ...note,
          id: `new-note-${index}`,
        })),
        defaults: SOURCE.defaults && {
          ...SOURCE.defaults,
          permissionMode: null,
        },
      });
    },
  );

  it.each([{ includeTasks: true }, { includeTasks: false }])(
    "never holds the main chat or the label, with the task list: $includeTasks",
    ({ includeTasks }) => {
      const file = serializeProjectFile(WITH_MAIN_CHAT, includeTasks);

      expect(file).not.toContain("mainChat");
      expect(file).not.toContain("chat-main");
      expect(file).not.toContain("labelId");
      expect(file).not.toContain("label-a");
    },
  );

  it("imports no main chat or label a file names, and keeps who started what", async () => {
    const file = fileOf({
      format: "traycer-project",
      version: 1,
      project: WITH_MAIN_CHAT,
    });

    const imported = importedInto({ projects: [] }, await projectIn(file));

    expect(imported).toMatchObject({
      mainChat: null,
      labelId: null,
      startTasksAutomatically: false,
      tasks: [{ startedByMainChat: true }],
    });
  });

  it.each([
    {
      name: "malformed JSON",
      file: new Blob(['{"format":"traycer-project",']),
      message: "This file couldn't be read. It may be damaged.",
    },
    {
      name: "another format",
      file: fileOf({ format: "other", version: 1, project: SOURCE }),
      message: "This isn't a Traycer project file.",
    },
    {
      name: "an unknown version",
      file: fileOf({ format: "traycer-project", version: 2, project: SOURCE }),
      message: "This version of Traycer can't open this project file.",
    },
    {
      name: "a project that cannot be stored",
      file: fileOf({
        format: "traycer-project",
        version: 1,
        project: { ...SOURCE, color: "red" },
      }),
      message: "This project file is damaged and can't be imported.",
    },
  ])("refuses $name", async ({ file, message }) => {
    expect(await readProjectFile(file)).toEqual({ kind: "refused", message });
  });

  it("never exports the main chat or the label, and imports neither", async () => {
    const source: Project = {
      ...SOURCE,
      mainChat: {
        taskId: "task-0",
        chatId: "chat-main",
        hostId: "host-a",
        startedAt: 12,
      },
      labelId: "label-1",
    };

    const written: unknown = JSON.parse(serializeProjectFile(source, true));

    expect(written).not.toHaveProperty("project.mainChat");
    expect(written).not.toHaveProperty("project.labelId");
    const [imported] = importInto(
      { projects: [] },
      // A hand-edited file that does name them.
      await projectIn(
        fileOf({
          format: "traycer-project",
          version: 1,
          project: source,
        }),
      ),
    ).projects;
    expect(imported.mainChat).toBeNull();
    expect(imported.labelId).toBeNull();
  });

  it("fits a project with every bounded text and the task list full", async () => {
    // Three bytes a character in UTF-8.
    const text = (length: number): string => "中".repeat(length);
    const full = projectFixture({
      name: text(PROJECT_NAME_MAX_LENGTH),
      description: text(PROJECT_DESCRIPTION_MAX_LENGTH),
      instructions: text(PROJECT_INSTRUCTIONS_MAX_LENGTH),
      notes: Array.from({ length: PROJECT_NOTES_MAX_COUNT }, (_, index) => ({
        id: `note-${index}`,
        title: text(PROJECT_NOTE_TITLE_MAX_LENGTH),
        body: text(PROJECT_NOTE_BODY_MAX_LENGTH),
        includeInNewTasks: true,
        updatedAt: 1,
        source: {
          taskId: "task-0",
          artifactTitle: text(PROJECT_NOTE_TITLE_MAX_LENGTH),
        },
      })),
      tasks: taskFixtures(PROJECT_TASKS_MAX_COUNT),
    });
    const file = new Blob([serializeProjectFile(full, true)]);

    expect(file.size).toBeLessThanOrEqual(PROJECT_FILE_MAX_BYTES);
    expect(await projectIn(file)).toEqual(full);
  });

  it("refuses an oversize file without reading it", async () => {
    const file = new Blob([new Uint8Array(PROJECT_FILE_MAX_BYTES + 1)]);
    const text = vi.spyOn(file, "text");

    expect(await readProjectFile(file)).toEqual({
      kind: "refused",
      message: "This file is too large to be a project file.",
    });
    expect(text).not.toHaveBeenCalled();
  });
});

describe("importing a project", () => {
  it.each([
    { taken: ["Other"], expected: "Release" },
    { taken: ["Release"], expected: "Release (imported)" },
    {
      taken: ["Release", "Release (imported)"],
      expected: "Release (imported 2)",
    },
  ])("names it $expected beside $taken", ({ taken, expected }) => {
    expect(importedInto(named(taken), SOURCE).name).toBe(expected);
  });

  it("shortens a long name to fit its suffix", () => {
    const name = "n".repeat(PROJECT_NAME_MAX_LENGTH);

    const imported = importedInto(named([name]), { ...SOURCE, name });

    expect(imported.name).toBe(
      `${"n".repeat(PROJECT_NAME_MAX_LENGTH - " (imported)".length)} (imported)`,
    );
  });

  it.each<{
    readonly name: string;
    readonly defaults: ProjectTaskDefaults;
    readonly expected: ProjectTaskDefaults | null;
  }>([
    {
      name: "keeps the file's other choices",
      defaults: {
        harnessId: "claude",
        model: "opus",
        reasoningEffort: "high",
        permissionMode: "full_access",
        worktreeByFolderKey: WORKTREE_CHOICES,
      },
      expected: {
        harnessId: "claude",
        model: "opus",
        reasoningEffort: "high",
        permissionMode: null,
        worktreeByFolderKey: WORKTREE_CHOICES,
      },
    },
    {
      name: "has no defaults left when that was the only choice",
      defaults: {
        harnessId: null,
        model: null,
        reasoningEffort: null,
        permissionMode: "full_access",
        worktreeByFolderKey: {},
      },
      expected: null,
    },
  ])(
    "does not take the file's permission mode, and $name",
    async ({ defaults, expected }) => {
      const file = new Blob([
        serializeProjectFile({ ...SOURCE, defaults }, false),
      ]);

      const imported = importedInto({ projects: [] }, await projectIn(file));

      expect(imported.defaults).toEqual(expected);
    },
  );

  it("adds it last and not archived", () => {
    const state = named(["First", "Second"]);

    const next = importInto(state, { ...SOURCE, archived: true });

    expect(next.projects.slice(0, -1)).toEqual(state.projects);
    expect(next.projects.at(-1)).toMatchObject({
      id: "imported",
      archived: false,
    });
  });

  it("leaves a task already filed here where it is", () => {
    const [filed, free] = taskFixtures(2);
    const state: ProjectsState = {
      projects: [projectFixture({ tasks: [filed] })],
    };

    const next = importInto(state, { ...SOURCE, tasks: [filed, free] });

    expect(next.projects.map((project) => project.tasks)).toEqual([
      [filed],
      [free],
    ]);
  });

  it("changes nothing at the project limit", () => {
    const state = named(
      Array.from(
        { length: PROJECTS_MAX_COUNT },
        (_, index) => `Project ${index}`,
      ),
    );

    expect(importInto(state, SOURCE)).toBe(state);
  });
});

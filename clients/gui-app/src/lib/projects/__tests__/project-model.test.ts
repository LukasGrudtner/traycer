import { describe, expect, it } from "vitest";
import {
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_FOLDERS_MAX_COUNT,
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_NOTES_MAX_COUNT,
  PROJECT_NOTE_BODY_MAX_LENGTH,
  PROJECT_NOTE_TITLE_MAX_LENGTH,
  PROJECT_TASKS_MAX_COUNT,
  PROJECTS_MAX_COUNT,
  parseProjectsState,
  projectFolderKey,
  type ProjectsState,
} from "@/lib/projects/project-model";
import {
  folderFixtures,
  noteFixtures,
  projectFixture,
  taskFixtures,
} from "./project-fixtures";

describe("parseProjectsState", () => {
  it.each([undefined, null, "garbage", 7, [], {}, { projects: "garbage" }])(
    "answers an empty state for %j",
    (raw) => {
      expect(parseProjectsState(raw)).toEqual({ projects: [] });
    },
  );

  it("drops malformed entries and keeps the valid ones beside them", () => {
    const valid = projectFixture({ id: "valid" });
    const folder = folderFixtures(1)[0];
    const note = noteFixtures(1)[0];
    const task = taskFixtures(1)[0];

    const parsed = parseProjectsState({
      projects: [
        null,
        "garbage",
        { ...valid, id: "" },
        { ...valid, id: "no-name", name: 7 },
        { ...valid, id: "bad-color", color: "red" },
        { ...valid, id: "bad-created", createdAt: "yesterday" },
        { ...valid, id: "bad-updated", updatedAt: null },
        {
          ...valid,
          description: 7,
          archived: "yes",
          instructions: null,
          folders: [
            null,
            { ...folder, hostId: "" },
            // Half a repository reads as none, and the folder stays.
            { ...folder, repo: { owner: "traycerai" } },
          ],
          notes: [{ ...note, includeInNewTasks: "yes" }, note],
          tasks: [{ ...task, addedAt: "now" }, task],
        },
      ],
    });

    expect(parsed).toEqual({
      projects: [{ ...valid, folders: [folder], notes: [note], tasks: [task] }],
    });
  });

  it("drops text over its limit with what holds it, or empties an optional field", () => {
    const valid = projectFixture({ id: "valid" });
    const note = noteFixtures(1)[0];

    const parsed = parseProjectsState({
      projects: [
        {
          ...valid,
          id: "long-name",
          name: "n".repeat(PROJECT_NAME_MAX_LENGTH + 1),
        },
        {
          ...valid,
          description: "d".repeat(PROJECT_DESCRIPTION_MAX_LENGTH + 1),
          instructions: "i".repeat(PROJECT_INSTRUCTIONS_MAX_LENGTH + 1),
          notes: [
            {
              ...note,
              id: "long-title",
              title: "t".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH + 1),
            },
            {
              ...note,
              id: "long-body",
              body: "b".repeat(PROJECT_NOTE_BODY_MAX_LENGTH + 1),
            },
          ],
        },
      ],
    });

    expect(parsed).toEqual({ projects: [valid] });
  });

  it("keeps the first entries of a list over its limit", () => {
    const folders = folderFixtures(PROJECT_FOLDERS_MAX_COUNT + 1);
    const notes = noteFixtures(PROJECT_NOTES_MAX_COUNT + 1);
    const tasks = taskFixtures(PROJECT_TASKS_MAX_COUNT + 1);
    const projects = Array.from(
      { length: PROJECTS_MAX_COUNT + 1 },
      (_, index) => projectFixture({ id: `project-${index}` }),
    );
    projects[0] = projectFixture({ id: "project-0", folders, notes, tasks });

    const parsed = parseProjectsState({ projects });

    expect(parsed.projects.map((project) => project.id)).toEqual(
      projects.slice(0, PROJECTS_MAX_COUNT).map((project) => project.id),
    );
    expect(parsed.projects[0].folders).toEqual(
      folders.slice(0, PROJECT_FOLDERS_MAX_COUNT),
    );
    expect(parsed.projects[0].notes).toEqual(
      notes.slice(0, PROJECT_NOTES_MAX_COUNT),
    );
    expect(parsed.projects[0].tasks).toEqual(
      tasks.slice(0, PROJECT_TASKS_MAX_COUNT),
    );
  });

  it("round-trips a full valid state through JSON", () => {
    const state: ProjectsState = {
      projects: [
        projectFixture({
          id: "a",
          name: "n".repeat(PROJECT_NAME_MAX_LENGTH),
          description: "d".repeat(PROJECT_DESCRIPTION_MAX_LENGTH),
          instructions: "i".repeat(PROJECT_INSTRUCTIONS_MAX_LENGTH),
          folders: [
            {
              hostId: "host-a",
              workspacePath: "/work/traycer",
              name: "traycer",
              repo: { owner: "traycerai", repo: "traycer" },
            },
          ],
          notes: [
            {
              id: "note-a",
              title: "t".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH),
              body: "b".repeat(PROJECT_NOTE_BODY_MAX_LENGTH),
              includeInNewTasks: true,
              updatedAt: 3,
              source: {
                taskId: "task-a",
                artifactTitle: "t".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH),
              },
            },
          ],
          tasks: taskFixtures(2),
          defaults: {
            harnessId: "claude",
            model: "opus",
            reasoningEffort: "high",
            permissionMode: "auto",
            worktreeByFolderKey: {
              [projectFolderKey("host-a", "/work/traycer")]: {
                kind: "local",
                workspacePath: "/work/traycer",
                repoIdentifier: { owner: "traycerai", repo: "traycer" },
                isPrimary: true,
              },
            },
          },
        }),
        projectFixture({ id: "b", archived: true, updatedAt: 4 }),
      ],
    };

    expect(parseProjectsState(JSON.parse(JSON.stringify(state)))).toEqual(
      state,
    );
  });

  it("reads a record stored without defaults or note sources", () => {
    const stored = {
      id: "a",
      name: "A",
      color: "#112233",
      createdAt: 1,
      updatedAt: 1,
      notes: [
        {
          id: "note-a",
          title: "Note",
          body: "",
          includeInNewTasks: true,
          updatedAt: 1,
        },
      ],
    };

    const [project] = parseProjectsState({ projects: [stored] }).projects;

    expect(project.defaults).toBeNull();
    expect(project.notes[0].source).toBeNull();
  });

  it("reads a malformed default or note source as null and keeps the rest", () => {
    const folders = folderFixtures(1);
    const note = noteFixtures(1)[0];
    const key = projectFolderKey("host-a", "/work/0");

    const [project] = parseProjectsState({
      projects: [
        {
          ...projectFixture({ folders }),
          notes: [
            {
              ...note,
              source: {
                taskId: "task-a",
                artifactTitle: "t".repeat(PROJECT_NOTE_TITLE_MAX_LENGTH + 1),
              },
            },
          ],
          defaults: {
            harnessId: "not-a-harness",
            model: "opus",
            reasoningEffort: 7,
            permissionMode: "root",
            worktreeByFolderKey: {
              // Names another path than the folder it is keyed by.
              [key]: {
                kind: "local",
                workspacePath: "/elsewhere",
                repoIdentifier: null,
                isPrimary: true,
              },
            },
          },
        },
      ],
    }).projects;

    expect(project.notes).toEqual([note]);
    expect(project.defaults).toEqual({
      harnessId: null,
      model: "opus",
      reasoningEffort: null,
      permissionMode: null,
      worktreeByFolderKey: {},
    });
  });

  it("leaves a task listed in two projects in the first", () => {
    const tasks = taskFixtures(1);

    const parsed = parseProjectsState({
      projects: [
        projectFixture({ id: "a", tasks }),
        projectFixture({ id: "b", tasks }),
      ],
    });

    expect(parsed.projects.map((project) => project.tasks)).toEqual([
      tasks,
      [],
    ]);
  });
});

describe("a stored project's main chat fields", () => {
  const MAIN_CHAT = {
    taskId: "task-0",
    chatId: "chat-main",
    hostId: "host-a",
    startedAt: 7,
  };

  it("read as their defaults on a project saved without them", () => {
    const stored = {
      id: "a",
      name: "A",
      color: "#112233",
      createdAt: 1,
      updatedAt: 1,
      tasks: [{ taskId: "task-0", title: "task 0", addedAt: 1 }],
    };

    const [project] = parseProjectsState({ projects: [stored] }).projects;

    expect(project).toMatchObject({
      mainChat: null,
      startTasksAutomatically: true,
      labelId: null,
      tasks: [{ taskId: "task-0", startedByMainChat: false }],
    });
  });

  it.each([
    { name: "is not a record", mainChat: "chat-main" },
    { name: "has no chat", mainChat: { ...MAIN_CHAT, chatId: "" } },
    { name: "has no host", mainChat: { ...MAIN_CHAT, hostId: undefined } },
    { name: "has no start time", mainChat: { ...MAIN_CHAT, startedAt: "7" } },
    {
      name: "names a task not filed in the project",
      mainChat: { ...MAIN_CHAT, taskId: "task-elsewhere" },
    },
  ])("read a main chat that $name as none", ({ mainChat }) => {
    const stored = projectFixture({ tasks: taskFixtures(1) });

    const [project] = parseProjectsState({
      projects: [{ ...stored, mainChat }],
    }).projects;

    expect(project.mainChat).toBeNull();
    expect(project.tasks).toEqual(taskFixtures(1));
  });

  it("drop a main chat whose task an earlier project already holds", () => {
    const projects = ["a", "b"].map((id) =>
      projectFixture({ id, tasks: taskFixtures(1), mainChat: MAIN_CHAT }),
    );

    const parsed = parseProjectsState({ projects });

    expect(parsed.projects.map((project) => project.mainChat)).toEqual([
      MAIN_CHAT,
      null,
    ]);
    expect(parsed.projects[1].tasks).toEqual([]);
  });
});
